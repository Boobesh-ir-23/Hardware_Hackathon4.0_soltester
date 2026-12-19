/* Hardware PWM servo bench runner; no motor timer is started in this mode. */
#include "servo_bench.h"
#include <stdbool.h>
#include <stdint.h>
#include "app_config.h"
#include "board.h"
#include "motor_bench.h"
#include "servo_motion.h"
#include "driver/gpio.h"
#include "driver/ledc.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

#define SERVO_DUTY_SCALE (16384U)
static const char *const TAG = "servo_bench";

/* One channel owner checks both buffered duty write and hardware update. */
static esp_err_t servo_write(uint32_t pulse_us)
{
    const uint32_t duty = (uint32_t)(((uint64_t)pulse_us * SERVO_DUTY_SCALE +
                                     APP_SERVO_FRAME_US / 2U) / APP_SERVO_FRAME_US);
    esp_err_t status = ledc_set_duty(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_0, duty);
    if (status == ESP_OK)
    {
        status = ledc_update_duty(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_0);
    }
    return status;
}

void servo_bench_run(void)
{
    if (!motor_bench_disable())
    {
        ESP_LOGE(TAG, "Stepper inactive setup failed; servo refused");
        return;
    }
    const TickType_t update_ticks = pdMS_TO_TICKS(APP_SERVO_FRAME_US / 1000U);
    esp_err_t status = gpio_set_level(BOARD_LED_GPIO, board_led_level(false));
    if (status == ESP_OK)
    {
        status = gpio_set_direction(BOARD_LED_GPIO, GPIO_MODE_OUTPUT);
    }
    if (status == ESP_OK)
    {
        status = gpio_set_level(BOARD_SERVO_GPIO, 0U);
    }
    if (status == ESP_OK)
    {
        status = gpio_set_direction(BOARD_SERVO_GPIO, GPIO_MODE_OUTPUT);
    }
    if ((status != ESP_OK) || (update_ticks == 0U))
    {
        ESP_LOGE(TAG, "Signal setup or update period invalid");
        return;
    }
    ESP_LOGW(TAG, "SERVO ONLY: steppers OFF; detach probe; PWM begins after 2s");
    vTaskDelay(pdMS_TO_TICKS(APP_SERVO_STARTUP_US / 1000U));
    const ledc_timer_config_t timer = {
        .speed_mode = LEDC_LOW_SPEED_MODE, .duty_resolution = LEDC_TIMER_14_BIT,
        .timer_num = LEDC_TIMER_0, .freq_hz = 1000000U / APP_SERVO_FRAME_US,
        .clk_cfg = LEDC_AUTO_CLK
    };
    status = ledc_timer_config(&timer);
    bool channel_ready = false;
    if (status == ESP_OK)
    {
        const ledc_channel_config_t channel = {
            .gpio_num = BOARD_SERVO_GPIO, .speed_mode = LEDC_LOW_SPEED_MODE,
            .channel = LEDC_CHANNEL_0, .intr_type = LEDC_INTR_DISABLE,
            .timer_sel = LEDC_TIMER_0, .duty = 0U, .hpoint = 0
        };
        status = ledc_channel_config(&channel);
        channel_ready = status == ESP_OK;
    }
    const int64_t start_us = esp_timer_get_time();
    uint64_t last_second = UINT64_MAX;
    bool led_on = false;
    while (status == ESP_OK)
    {
        const uint64_t elapsed_us = (uint64_t)(esp_timer_get_time() - start_us);
        const uint32_t pulse_us = servo_motion_pulse_us(elapsed_us);
        status = servo_write(pulse_us);
        const uint64_t second = elapsed_us / ((uint64_t)APP_LED_HALF_PERIOD_MS * 1000U);
        if (second != last_second)
        {
            last_second = second;
            ESP_LOGI(TAG, "Servo pulse command=%lu us; steppers disabled", (unsigned long)pulse_us);
            led_on = !led_on;
            if (gpio_set_level(BOARD_LED_GPIO, board_led_level(led_on)) != ESP_OK)
            {
                status = ESP_FAIL;
            }
        }
        vTaskDelay(update_ticks);
    }
    if (channel_ready)
    {
        const esp_err_t stop_status = ledc_stop(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_0, 0U);
        ESP_LOGE(TAG, "Servo fault=%s; PWM disable=%s", esp_err_to_name(status), esp_err_to_name(stop_status));
    }
    else
    {
        ESP_LOGE(TAG, "PWM setup failed: %s", esp_err_to_name(status));
    }
}
