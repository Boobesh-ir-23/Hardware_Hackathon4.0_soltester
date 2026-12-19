/* ESP32-S3 LEDC driver for the MG90S probe servo (GPIO 8, 50 Hz, 14-bit). */
#include "servo_hw.h"

#include "app_config.h"
#include "board.h"
#include "cap_link.h"
#include "servo_scale.h"

#include "driver/ledc.h"
#include "esp_err.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

#define SERVO_LEDC_MODE    LEDC_LOW_SPEED_MODE
#define SERVO_LEDC_TIMER   LEDC_TIMER_0
#define SERVO_LEDC_CHANNEL LEDC_CHANNEL_0

static int s_servo_deg = APP_SERVO_UP_DEG;
static bool s_ready = false;

static void delay_ms(uint32_t ms)
{
    TickType_t ticks = pdMS_TO_TICKS(ms);
    if (ticks == 0U)
    {
        ticks = 1U;
    }
    vTaskDelay(ticks);
}

static void apply_duty(uint32_t duty)
{
    if (!s_ready)
    {
        return;
    }
    (void)ledc_set_duty(SERVO_LEDC_MODE, SERVO_LEDC_CHANNEL, duty);
    (void)ledc_update_duty(SERVO_LEDC_MODE, SERVO_LEDC_CHANNEL);
}

bool servo_hw_init(void)
{
    ledc_timer_config_t timer_cfg = {
        .speed_mode = SERVO_LEDC_MODE,
        .duty_resolution = LEDC_TIMER_14_BIT,
        .timer_num = SERVO_LEDC_TIMER,
        .freq_hz = APP_SERVO_LEDC_FREQ_HZ,
        .clk_cfg = LEDC_AUTO_CLK,
    };
    if (ledc_timer_config(&timer_cfg) != ESP_OK)
    {
        return false;
    }

    uint32_t initial_duty = servo_scale_deg_to_duty(APP_SERVO_UP_DEG);
    ledc_channel_config_t ch_cfg = {
        .gpio_num = BOARD_SERVO_GPIO,
        .speed_mode = SERVO_LEDC_MODE,
        .channel = SERVO_LEDC_CHANNEL,
        .intr_type = LEDC_INTR_DISABLE,
        .timer_sel = SERVO_LEDC_TIMER,
        .duty = initial_duty,
        .hpoint = 0,
    };
    if (ledc_channel_config(&ch_cfg) != ESP_OK)
    {
        return false;
    }

    s_ready = true;
    s_servo_deg = APP_SERVO_UP_DEG;
#if APP_SERVO_DISABLE_PWM_WHEN_IDLE
    servo_hw_pwm_off();
#else
    apply_duty(initial_duty);
#endif
    return true;
}

int servo_hw_deg(void)
{
    return s_servo_deg;
}

void servo_hw_write_deg(int deg)
{
    s_servo_deg = deg;
    apply_duty(servo_scale_deg_to_duty(deg));
}

void servo_hw_pwm_off(void)
{
    apply_duty(0U);
}

void servo_hw_to(int target_deg)
{
    int target = servo_scale_clamp_manual(target_deg);
    while (s_servo_deg != target)
    {
        s_servo_deg += (target > s_servo_deg) ? 1 : -1;
        apply_duty(servo_scale_deg_to_duty(s_servo_deg));
        delay_ms(APP_SERVO_STEP_MS);
    }
#if APP_SERVO_DISABLE_PWM_WHEN_IDLE
    if (s_servo_deg == APP_SERVO_UP_DEG)
    {
        servo_hw_pwm_off();
    }
#endif
    cap_link_printf("Servo at %d deg\n", s_servo_deg);
}

bool servo_hw_step_deep_abortable(bool (*abort_cb)(void))
{
    while (s_servo_deg > APP_SERVO_DEEP_DEG)
    {
        if ((abort_cb != NULL) && abort_cb())
        {
            return false;
        }
        s_servo_deg--;
        apply_duty(servo_scale_deg_to_duty(s_servo_deg));
        delay_ms(APP_SERVO_STEP_MS);
    }
    return true;
}

void servo_hw_lift_if_down(void)
{
    if (s_servo_deg != APP_SERVO_UP_DEG)
    {
        cap_link_printf("Lifting probe first\n");
        servo_hw_to(APP_SERVO_UP_DEG);
    }
}
