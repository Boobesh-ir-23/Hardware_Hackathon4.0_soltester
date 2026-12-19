/* ESP32-S3 stepper & home limit switch driver for Glyph S3 bare PCB tester. */
#include "motion_hw.h"

#include "app_config.h"
#include "board.h"
#include "cap_link.h"
#include "servo_hw.h"
#include "xy_motion.h"

#include "driver/gpio.h"
#include "esp_rom_sys.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

#include <math.h>
#include <stdlib.h>

static const gpio_num_t k_xp[4] = BOARD_X_PINS;
static const gpio_num_t k_yp[4] = BOARD_Y_PINS;

static int s_ph_x = 0;
static int s_ph_y = 0;
static long s_pos_x = 0;
static long s_pos_y = 0;
static long s_min_x_steps = 0;
static long s_min_y_steps = 0;
static bool s_homed_x = false;
static bool s_homed_y = false;
static bool s_last_hit_switch = false;
static float s_target_x = 0.0f;
static float s_target_y = 0.0f;
static int s_cruise_hz = APP_CRUISE_HZ_DEFAULT;

static void delay_ms(uint32_t ms)
{
    TickType_t ticks = pdMS_TO_TICKS(ms);
    if (ticks == 0U)
    {
        ticks = 1U;
    }
    vTaskDelay(ticks);
}

static void coils_off(const gpio_num_t *pins)
{
    for (int i = 0; i < 4; ++i)
    {
        (void)gpio_set_level(pins[i], 0U);
    }
}

void motion_hw_coils_off_all(void)
{
    coils_off(k_xp);
    coils_off(k_yp);
}

static void step_coils(const gpio_num_t *pins, int *phase, int direction)
{
    *phase = xy_next_phase(*phase, direction);
    const uint8_t *pat = xy_coil_pattern(*phase);
    for (int i = 0; i < 4; ++i)
    {
        (void)gpio_set_level(pins[i], pat[i]);
    }
}

static bool init_motor_pins(const gpio_num_t *pins)
{
    for (int i = 0; i < 4; ++i)
    {
        if (gpio_set_level(pins[i], 0U) != ESP_OK)
        {
            return false;
        }
        gpio_config_t cfg = {
            .pin_bit_mask = (1ULL << (uint32_t)pins[i]),
            .mode = GPIO_MODE_OUTPUT,
            .pull_up_en = GPIO_PULLUP_DISABLE,
            .pull_down_en = GPIO_PULLDOWN_DISABLE,
            .intr_type = GPIO_INTR_DISABLE,
        };
        if (gpio_config(&cfg) != ESP_OK)
        {
            return false;
        }
        if (gpio_set_level(pins[i], 0U) != ESP_OK)
        {
            return false;
        }
    }
    return true;
}

bool motion_hw_init(void)
{
    if (!init_motor_pins(k_xp) || !init_motor_pins(k_yp))
    {
        motion_hw_coils_off_all();
        return false;
    }

    gpio_config_t sw_cfg = {
        .pin_bit_mask = (1ULL << (uint32_t)BOARD_HOME_X_GPIO) |
                        (1ULL << (uint32_t)BOARD_HOME_Y_GPIO),
        .mode = GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_ENABLE,
        .pull_down_en = GPIO_PULLDOWN_DISABLE,
        .intr_type = GPIO_INTR_DISABLE,
    };
    if (gpio_config(&sw_cfg) != ESP_OK)
    {
        motion_hw_coils_off_all();
        return false;
    }
    motion_hw_coils_off_all();
    return true;
}

bool motion_hw_switch_pressed(char axis)
{
    gpio_num_t sw = (axis == 'X') ? (gpio_num_t)BOARD_HOME_X_GPIO : (gpio_num_t)BOARD_HOME_Y_GPIO;
    return board_switch_is_pressed(gpio_get_level(sw));
}

bool motion_hw_switches_open(void)
{
    return !motion_hw_switch_pressed('X') && !motion_hw_switch_pressed('Y');
}

void motion_hw_print_switches(void)
{
    cap_link_printf("X switch: %s   Y switch: %s\n",
                    motion_hw_switch_pressed('X') ? "PRESSED" : "open",
                    motion_hw_switch_pressed('Y') ? "PRESSED" : "open");
}

void motion_hw_set_cruise_hz(int hz)
{
    if ((hz >= APP_CRUISE_HZ_MIN) && (hz <= APP_CRUISE_HZ_MAX))
    {
        s_cruise_hz = hz;
    }
}

int motion_hw_cruise_hz(void)
{
    return s_cruise_hz;
}

bool motion_hw_is_homed(void)
{
    return s_homed_x && s_homed_y;
}

float motion_hw_target_x(void) { return s_target_x; }
float motion_hw_target_y(void) { return s_target_y; }

float motion_hw_grid_x(void)
{
    return s_homed_x ? xy_grid_x_mm((float)s_pos_x / APP_STEPS_MM_X) : 0.0f;
}

float motion_hw_grid_y(void)
{
    return s_homed_y ? ((float)s_pos_y / APP_STEPS_MM_Y) : 0.0f;
}

void motion_hw_print_pos(void)
{
    if (!s_homed_x || !s_homed_y)
    {
        cap_link_printf("X %s, Y %s. Send h before moving.\n",
                        s_homed_x ? "homed" : "unhomed",
                        s_homed_y ? "homed" : "unhomed");
        return;
    }
    cap_link_printf("Estimated grid: X = %.2f mm, Y = %.2f mm\n",
                    xy_grid_x_mm((float)s_pos_x / APP_STEPS_MM_X),
                    (float)s_pos_y / APP_STEPS_MM_Y);
}

static bool stop_requested(void)
{
    if (cap_link_consume_stop())
    {
        cap_link_printf("STOPPED by key\n");
        return true;
    }
    return false;
}

static bool abort_motion(void)
{
    if (!stop_requested() && motion_hw_switches_open())
    {
        return false;
    }
    s_homed_x = false;
    s_homed_y = false;
    cap_link_printf("Stop or limit. Re-home required.\n");
    return true;
}

static long move_steps(char axis, int dir, long n, uint32_t us, bool stop_at_switch)
{
    servo_hw_lift_if_down();
    const gpio_num_t *pins = (axis == 'X') ? k_xp : k_yp;
    int *ph = (axis == 'X') ? &s_ph_x : &s_ph_y;
    int home_dir = (axis == 'X') ? APP_HOME_DIR_X : APP_HOME_DIR_Y;
    int motor_dir = -home_dir * dir;
    long i = 0;
    s_last_hit_switch = false;

    for (; i < n; ++i)
    {
        if (stop_at_switch && motion_hw_switch_pressed(axis))
        {
            delay_ms(5U);
            if (motion_hw_switch_pressed(axis))
            {
                s_last_hit_switch = true;
                break;
            }
        }
        if (stop_requested())
        {
            break;
        }
        step_coils(pins, ph, motor_dir);
        if ((i & 31L) == 31L)
        {
            vTaskDelay(1U);
        }
        esp_rom_delay_us(us);
    }
    coils_off(pins);
    if (axis == 'X')
    {
        s_pos_x += (long)dir * i;
    }
    else
    {
        s_pos_y += (long)dir * i;
    }
    return i;
}

static long release_switch(char axis, float mm, const char *stage)
{
    gpio_num_t sw = (axis == 'X') ? (gpio_num_t)BOARD_HOME_X_GPIO : (gpio_num_t)BOARD_HOME_Y_GPIO;
    const long nominal = xy_mm_to_steps(axis, mm);
    const long limit = xy_mm_to_steps(axis, 3.0f);
    const long increment = xy_mm_to_steps(axis, 0.25f);
    long done = 0;

    cap_link_printf("%c %s: pull off %.2f mm\n", axis, stage, mm);
    while (done < limit)
    {
        long n = (done == 0) ? nominal : ((increment < (limit - done)) ? increment : (limit - done));
        if (move_steps(axis, 1, n, APP_SLOW_STEP_US, false) != n)
        {
            return -1L;
        }
        done += n;
        delay_ms(40U);
        bool open = !motion_hw_switch_pressed(axis);
        delay_ms(10U);
        open = open && !motion_hw_switch_pressed(axis);
        cap_link_printf("%c GPIO%d after %.2f mm commanded: %s\n",
                        axis, (int)sw, (float)done / xy_steps_per_mm(axis),
                        open ? "open" : "PRESSED");
        if (stop_requested())
        {
            return -1L;
        }
        if (open)
        {
            return done - nominal;
        }
    }
    cap_link_printf("ERROR: %c %s still pressed at 3 mm. Check switch and carriage.\n", axis, stage);
    return -1L;
}

bool motion_hw_home_axis(char axis)
{
    if (axis == 'X')
    {
        s_homed_x = false;
    }
    else
    {
        s_homed_y = false;
    }
    cap_link_printf("Homing %c...\n", axis);
    if (motion_hw_switch_pressed(axis) && (release_switch(axis, 3.0f, "initial") < 0L))
    {
        return false;
    }
    (void)move_steps(axis, -1, xy_mm_to_steps(axis, APP_MAX_TRAVEL_MM), APP_FAST_STEP_US, true);
    if (!s_last_hit_switch)
    {
        cap_link_printf("ERROR: %c fast seek stopped without contact.\n", axis);
        return false;
    }
    long extra = release_switch(axis, 2.0f, "fast touch");
    if (extra < 0L)
    {
        return false;
    }
    (void)move_steps(axis, -1, xy_mm_to_steps(axis, 3.0f) + extra, APP_SLOW_STEP_US, true);
    if (!s_last_hit_switch)
    {
        cap_link_printf("ERROR: %c slow seek stopped without contact.\n", axis);
        return false;
    }
    extra = release_switch(axis, 1.0f, "slow touch");
    if (extra < 0L)
    {
        return false;
    }
    float offset = (float)extra / xy_steps_per_mm(axis);
    if (axis == 'X')
    {
        s_min_x_steps = s_pos_x = extra;
        s_target_x = xy_grid_x_mm(offset);
        s_homed_x = true;
    }
    else
    {
        s_min_y_steps = s_pos_y = extra;
        s_target_y = offset;
        s_homed_y = true;
    }
    cap_link_printf("%c homed. Minimum coordinate %.3f mm\n", axis, offset);
    return true;
}

bool motion_hw_home_both(void)
{
    s_homed_y = false;
    bool ok = motion_hw_home_axis('X') && motion_hw_home_axis('Y');
    motion_hw_print_pos();
    return ok;
}

static bool coordinated(long dx, long dy)
{
    const long nx = labs(dx);
    const long ny = labs(dy);
    const long ticks = (nx > ny) ? nx : ny;
    const int sx = (dx > 0) ? 1 : -1;
    const int sy = (dy > 0) ? 1 : -1;
    long ax = ticks / 2;
    long ay = ticks / 2;
    bool ok = true;

    for (long i = 0; i < ticks; ++i)
    {
        if (abort_motion())
        {
            ok = false;
            break;
        }
        uint32_t t0 = (uint32_t)esp_timer_get_time();
        ax += nx;
        ay += ny;
        if (ax >= ticks)
        {
            ax -= ticks;
            step_coils(k_xp, &s_ph_x, -APP_HOME_DIR_X * sx);
            s_pos_x += sx;
        }
        if (ay >= ticks)
        {
            ay -= ticks;
            step_coils(k_yp, &s_ph_y, -APP_HOME_DIR_Y * sy);
            s_pos_y += sy;
        }
        int hz = xy_tick_rate_hz(i, ticks, APP_START_HZ, s_cruise_hz, APP_ACCEL_HZ_S);
        uint32_t period = 1000000UL / (uint32_t)hz;
        if ((i & 31L) == 31L)
        {
            vTaskDelay(1U);
        }
        uint32_t elapsed = (uint32_t)esp_timer_get_time() - t0;
        if (elapsed < period)
        {
            esp_rom_delay_us(period - elapsed);
        }
    }
    motion_hw_coils_off_all();
    return ok && !abort_motion();
}

bool motion_hw_go_to(float xmm, float ymm)
{
    if (!s_homed_x || !s_homed_y)
    {
        cap_link_printf("ERROR: home first (send h)\n");
        return false;
    }
    if (!xy_in_bounds(xmm, ymm))
    {
        cap_link_printf("ERROR: out of range. X 0..%.0f, Y 0..%.0f mm\n",
                        APP_X_MAX_MM, APP_Y_MAX_MM);
        return false;
    }
    cap_link_printf("Going to X = %.2f, Y = %.2f mm\n", xmm, ymm);
    long dx = xy_mm_to_steps('X', xy_raw_x_mm(xmm)) - s_pos_x;
    long dy = xy_mm_to_steps('Y', ymm) - s_pos_y;
    if ((s_pos_x + dx < s_min_x_steps) || (s_pos_y + dy < s_min_y_steps))
    {
        cap_link_printf("Below switch clearance. Minimum X %.3f, Y %.3f mm\n",
                        xy_grid_x_mm((float)s_min_x_steps / APP_STEPS_MM_X),
                        (float)s_min_y_steps / APP_STEPS_MM_Y);
        return false;
    }
    cap_link_printf("Absolute half steps X=%ld Y=%ld\n", s_pos_x + dx, s_pos_y + dy);
    servo_hw_lift_if_down();
    if (!coordinated(dx, dy))
    {
        return false;
    }
    s_target_x = xmm;
    s_target_y = ymm;
    motion_hw_print_pos();
    return true;
}

static bool tap_abort(void)
{
    return abort_motion();
}

static bool tap(void)
{
    for (int i = 0; i < 10; ++i)
    {
        if (abort_motion())
        {
            return false;
        }
        delay_ms(10U);
    }
    bool ok = true;
    int deg = servo_hw_deg();
    while (deg > APP_SERVO_DOWN_DEG)
    {
        if (tap_abort())
        {
            ok = false;
            break;
        }
        deg--;
        servo_hw_write_deg(deg);
        delay_ms(APP_SERVO_STEP_MS);
    }
    for (int i = 0; ok && (i < 15); ++i)
    {
        ok = !abort_motion();
        delay_ms(10U);
    }
    servo_hw_to(APP_SERVO_UP_DEG);
    delay_ms(100U);
    return ok && !abort_motion();
}

static bool visit(float x, float y)
{
    return motion_hw_go_to(x, y) && tap();
}

bool motion_hw_run_route(bool repeat)
{
    servo_hw_lift_if_down();
    s_homed_y = false;
    if (!motion_hw_home_axis('X') || !motion_hw_home_axis('Y') || !tap())
    {
        s_homed_x = false;
        s_homed_y = false;
        cap_link_printf("Route stopped. Send h to home or run to restart.\n");
        return false;
    }
    unsigned long lap = 0;
    do
    {
        cap_link_printf("Lap %lu at %d half steps/s\n", ++lap, s_cruise_hz);
        for (int d = 10; d <= APP_ROUTE_EDGE_MM; d += 10)
        {
            if (!visit((float)d, (float)d))
            {
                s_homed_x = false;
                s_homed_y = false;
                cap_link_printf("Route stopped. Send h to home or run to restart.\n");
                return false;
            }
        }
        for (int y = APP_ROUTE_EDGE_MM - 10; y > 0; y -= 10)
        {
            if (!visit((float)APP_ROUTE_EDGE_MM, (float)y))
            {
                s_homed_x = false;
                s_homed_y = false;
                cap_link_printf("Route stopped. Send h to home or run to restart.\n");
                return false;
            }
        }
        if (!motion_hw_home_axis('Y') || !tap())
        {
            s_homed_x = false;
            s_homed_y = false;
            cap_link_printf("Route stopped. Send h to home or run to restart.\n");
            return false;
        }
        const float base_y = s_target_y;
        for (int x = APP_ROUTE_EDGE_MM - 10; x > 0; x -= 10)
        {
            if (!visit((float)x, base_y))
            {
                s_homed_x = false;
                s_homed_y = false;
                cap_link_printf("Route stopped. Send h to home or run to restart.\n");
                return false;
            }
        }
        if (!motion_hw_home_axis('X') || !tap())
        {
            s_homed_x = false;
            s_homed_y = false;
            cap_link_printf("Route stopped. Send h to home or run to restart.\n");
            return false;
        }
        motion_hw_print_pos();
        cap_link_printf("Lap %lu complete\n", lap);
    } while (repeat);
    return true;
}
