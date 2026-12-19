/* Single timer-task owner for synchronized ULN2003 motor outputs. */
#include "motor_bench.h"
#include <stddef.h>
#include <stdint.h>
#include "app_config.h"
#include "board.h"
#include "stepper_motion.h"
#include "axis_limit.h"
#include "driver/gpio.h"
#include "esp_err.h"
#include "esp_log.h"
#include "esp_timer.h"

static const gpio_num_t motor_pins[2][4] = {BOARD_X_PINS, BOARD_Y_PINS};
typedef struct
{
    stepper_motion_t motion;
    axis_limit_t limit;
    uint32_t resume_steps;
    int64_t next_step_us;
    uint8_t mask;
} bench_axis_t;
static bench_axis_t axes[2] = {[1] = {.motion = {.reverse = true}}};
static const gpio_num_t limit_pins[2] = {BOARD_HOME_X_GPIO, BOARD_HOME_Y_GPIO};
static esp_timer_handle_t motion_timer;
static int64_t startup_end_us;
static const char *const TAG = "motor_bench";

/* Writes all coils on one axis even after an individual write fails. */
static bool axis_write(size_t axis, uint8_t mask)
{
    bool succeeded = true;
    for (size_t coil = 0U; coil < 4U; coil++)
    {
        if (gpio_set_level(motor_pins[axis][coil], ((uint32_t)mask >> coil) & 1U) != ESP_OK)
        {
            succeeded = false;
        }
    }
    return succeeded;
}

/* Best-effort shutdown must attempt both axes independently. */
static bool motor_write(uint8_t x_mask, uint8_t y_mask)
{
    const bool x_ok = axis_write(0U, x_mask);
    const bool y_ok = axis_write(1U, y_mask);
    return x_ok && y_ok;
}

/* No catch-up stepping: delayed dispatch extends motion, never compresses steps.
 * All state is owned by the ESP timer task after startup returns.
 */
static void motor_tick(void *argument)
{
    (void)argument;
    bool succeeded = true;
    uint32_t next_delay_us = APP_LIMIT_POLL_US;
    for (size_t axis = 0U; axis < 2U; axis++)
    {
        bench_axis_t *const state = &axes[axis];
        const int64_t now_us = esp_timer_get_time();
        const bool was_running = state->limit.running;
        const bool is_open = gpio_get_level(limit_pins[axis]) != 0;
        const bool running = axis_limit_update(&state->limit, is_open, (uint32_t)(uint64_t)now_us);
        if (!running)
        {
            if (!axis_write(axis, 0U))
            {
                succeeded = false;
            }
            if (was_running)
            {
                ESP_LOGW(TAG, "Axis %c STOP: NC open/HIGH; coils OFF", axis == 0U ? 'X' : 'Y');
            }
        }
        else
        {
            if (!was_running)
            {
                state->resume_steps = 0U;
                static const uint8_t phases[8] = {1U, 3U, 2U, 6U, 4U, 12U, 8U, 9U};
                state->mask = phases[state->motion.phase];
                state->next_step_us = now_us + APP_MOTOR_SLOW_US;
                if (state->next_step_us < startup_end_us)
                {
                    state->next_step_us = startup_end_us;
                }
                ESP_LOGI(TAG, "Axis %c RESUME: NC LOW for 20ms; slow restart; count=%lu",
                         axis == 0U ? 'X' : 'Y', (unsigned long)state->motion.completed_steps);
            }
            if ((now_us >= state->next_step_us) && (gpio_get_level(limit_pins[axis]) == 0))
            {
                state->mask = stepper_motion_advance(&state->motion);
                if (state->resume_steps < APP_MOTOR_RAMP_STEPS)
                {
                    state->resume_steps++;
                }
                uint32_t delay_us = stepper_motion_delay_us(&state->motion);
                const uint32_t restart_delay_us = APP_MOTOR_SLOW_US -
                    ((APP_MOTOR_SLOW_US - APP_MOTOR_FAST_US) * state->resume_steps / APP_MOTOR_RAMP_STEPS);
                if (delay_us < restart_delay_us)
                {
                    delay_us = restart_delay_us;
                }
                state->next_step_us = now_us + delay_us;
                if (state->motion.completed_steps == 0U)
                {
                    ESP_LOGI(TAG, "Axis %c LEG complete: 20480 transitions; next=%s",
                             axis == 0U ? 'X' : 'Y', state->motion.reverse ? "reverse" : "forward");
                }
            }
            /* Recheck immediately before applying any energized pattern. */
            if (gpio_get_level(limit_pins[axis]) != 0)
            {
                (void)axis_limit_update(&state->limit, true, (uint32_t)(uint64_t)esp_timer_get_time());
                state->mask = 0U;
                ESP_LOGW(TAG, "Axis %c STOP: NC opened before output", axis == 0U ? 'X' : 'Y');
            }
            if (!axis_write(axis, state->mask))
            {
                succeeded = false;
            }
            const int64_t remaining_us = state->next_step_us - esp_timer_get_time();
            if ((remaining_us > 0) && (remaining_us < (int64_t)next_delay_us))
            {
                next_delay_us = (uint32_t)remaining_us;
            }
        }
    }
    if (succeeded)
    {
        succeeded = esp_timer_start_once(motion_timer, next_delay_us) == ESP_OK;
    }
    if (!succeeded)
    {
        const bool disabled = motor_write(0U, 0U);
        ESP_LOGE(TAG, "FAULT: both axes halted; coils_off=%d", (int)disabled);
    }
}

bool motor_bench_disable(void)
{
    if (motion_timer != NULL)
    {
        return false;
    }
    uint64_t pins = 0U;
    for (size_t axis = 0U; axis < 2U; axis++)
    {
        for (size_t coil = 0U; coil < 4U; coil++)
        {
            pins |= UINT64_C(1) << motor_pins[axis][coil];
        }
    }
    const bool low_ok = motor_write(0U, 0U);
    const gpio_config_t outputs = {
        .pin_bit_mask = pins, .mode = GPIO_MODE_OUTPUT,
        .pull_up_en = GPIO_PULLUP_DISABLE, .pull_down_en = GPIO_PULLDOWN_DISABLE,
        .intr_type = GPIO_INTR_DISABLE
    };
    const esp_err_t status = gpio_config(&outputs);
    const bool final_low_ok = motor_write(0U, 0U);
    return low_ok && (status == ESP_OK) && final_low_ok;
}

bool motor_bench_start(void)
{
    if (motion_timer != NULL)
    {
        ESP_LOGE(TAG, "Repeated startup refused");
        return false;
    }
    uint64_t output_mask = UINT64_C(1) << BOARD_SERVO_GPIO;
    for (size_t axis = 0U; axis < 2U; axis++)
    {
        for (size_t coil = 0U; coil < 4U; coil++)
        {
            output_mask |= UINT64_C(1) << motor_pins[axis][coil];
        }
    }
    const gpio_config_t outputs = {
        .pin_bit_mask = output_mask, .mode = GPIO_MODE_OUTPUT,
        .pull_up_en = GPIO_PULLUP_DISABLE, .pull_down_en = GPIO_PULLDOWN_DISABLE,
        .intr_type = GPIO_INTR_DISABLE
    };
    const gpio_config_t inputs = {
        .pin_bit_mask = (UINT64_C(1) << BOARD_HOME_X_GPIO) | (UINT64_C(1) << BOARD_HOME_Y_GPIO),
        .mode = GPIO_MODE_INPUT, .pull_up_en = GPIO_PULLUP_ENABLE,
        .pull_down_en = GPIO_PULLDOWN_DISABLE, .intr_type = GPIO_INTR_DISABLE
    };
    esp_err_t status = gpio_config(&outputs);
    bool succeeded = motor_write(0U, 0U);
    if (status == ESP_OK)
    {
        status = gpio_set_level(BOARD_SERVO_GPIO, 0U);
    }
    if (status == ESP_OK)
    {
        status = gpio_config(&inputs);
    }
    const esp_timer_create_args_t timer_args = {
        .callback = motor_tick, .name = "motor_halfstep", .dispatch_method = ESP_TIMER_TASK
    };
    if ((status == ESP_OK) && succeeded)
    {
        status = esp_timer_create(&timer_args, &motion_timer);
    }
    if ((status == ESP_OK) && succeeded)
    {
        /* Keep both axes inactive until their NC inputs qualify. */
        startup_end_us = esp_timer_get_time() + APP_MOTOR_STARTUP_US;
        succeeded = motor_write(0U, 0U);
        if (succeeded)
        {
            status = esp_timer_start_once(motion_timer, APP_LIMIT_POLL_US);
        }
    }
    if ((status != ESP_OK) || !succeeded)
    {
        const bool disabled = motor_write(0U, 0U);
        ESP_LOGE(TAG, "Startup failed: %s; deenergized=%d", esp_err_to_name(status), (int)disabled);
        return false;
    }
    ESP_LOGI(TAG, "NC limits armed X=GPIO6 Y=GPIO7: HIGH stops/coils OFF; LOW 20ms resumes; X forward/Y reverse; %lu transitions/leg",
             (unsigned long)(APP_MOTOR_STEPS_PER_REV * APP_MOTOR_REVOLUTIONS));
    return true;
}
