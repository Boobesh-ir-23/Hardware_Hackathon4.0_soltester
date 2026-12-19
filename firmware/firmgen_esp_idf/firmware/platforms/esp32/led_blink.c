/* ESP-IDF green LED runner; exclusively owns the configured LED output. */
#include "led_blink.h"

#include <stdbool.h>
#include "app_config.h"
#include "board.h"
#include "driver/gpio.h"
#include "esp_err.h"
#include "esp_log.h"
#include "sdkconfig.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

static const char *const TAG = "led_blink";

void led_blink_run(void)
{
    const gpio_num_t led_gpio = (gpio_num_t)BOARD_LED_GPIO;
    const TickType_t delay_ticks = pdMS_TO_TICKS(APP_LED_HALF_PERIOD_MS);
    bool is_on = false;
    esp_err_t status = gpio_reset_pin(led_gpio);

    if (status == ESP_OK)
    {
        status = gpio_set_level(led_gpio, board_led_level(false));
    }
    if (status == ESP_OK)
    {
        status = gpio_set_direction(led_gpio, GPIO_MODE_OUTPUT);
    }
    if ((status != ESP_OK) || (delay_ticks == 0U))
    {
        ESP_LOGE(TAG, "LED initialization failed: %s, delay_ticks=%lu",
                 esp_err_to_name(status), (unsigned long)delay_ticks);
        status = gpio_set_level(led_gpio, board_led_level(false));
        if (status != ESP_OK)
        {
            ESP_LOGE(TAG, "LED inactive cleanup failed: %s", esp_err_to_name(status));
        }
        return;
    }


    for (;;)
    {
        is_on = !is_on;
        status = gpio_set_level(led_gpio, board_led_level(is_on));
        if (status != ESP_OK)
        {
            ESP_LOGE(TAG, "LED write failed: %s", esp_err_to_name(status));
            status = gpio_set_level(led_gpio, board_led_level(false));
            if (status != ESP_OK)
            {
                ESP_LOGE(TAG, "LED inactive write failed: %s", esp_err_to_name(status));
            }
            return;
        }

        /* Relative delay avoids catch-up bursts if logging or scheduling runs late. */
        vTaskDelay(delay_ticks);
    }
}
