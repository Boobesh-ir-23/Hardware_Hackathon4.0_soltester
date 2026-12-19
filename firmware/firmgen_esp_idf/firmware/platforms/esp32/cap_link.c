/* USB Serial/JTAG exclusive protocol owner; SDK rings allocate once at startup. */
#include "cap_link.h"
#include "cap_protocol.h"
#include "led_blink.h"
#include "app_config.h"
#include "driver/usb_serial_jtag.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

static cap_protocol_t protocol;
static char reply[APP_PROTOCOL_REPLY_BYTES];
static StaticTask_t heartbeat_task;
static StackType_t heartbeat_stack[APP_LINK_LED_STACK_BYTES / sizeof(StackType_t)];

/* Dedicated static task keeps heartbeat independent of USB host backpressure. */
static void heartbeat(void *argument)
{
    (void)argument;
    led_blink_run();
    vTaskDelete(NULL);
}

void cap_link_run(void)
{
    esp_log_level_set("*", ESP_LOG_NONE);
    TaskHandle_t task = xTaskCreateStatic(heartbeat, "heartbeat", sizeof(heartbeat_stack),
                                        NULL, 1U, heartbeat_stack, &heartbeat_task);
    if (task == NULL)
    {
        return;
    }
    usb_serial_jtag_driver_config_t config = {
        .rx_buffer_size = APP_LINK_RX_BYTES,
        .tx_buffer_size = APP_LINK_TX_BYTES
    };
    if (usb_serial_jtag_driver_install(&config) != ESP_OK)
    {
        return;
    }
    cap_protocol_init(&protocol);
    TickType_t wait_ticks = pdMS_TO_TICKS(APP_LINK_POLL_MS);
    if (wait_ticks == 0U)
    {
        wait_ticks = 1U;
    }
    size_t pending = 0U;
    size_t sent = 0U;
    for (;;)
    {
        if (sent < pending)
        {
            int count = usb_serial_jtag_write_bytes(&reply[sent], pending - sent, 0U);
            if ((count > 0) && ((size_t)count <= pending - sent))
            {
                sent += (size_t)count;
            }
            /* Retain unsent bytes; do not execute another command until queued.
             * SDK RX ring applies finite buffering while the host drains replies. */
            vTaskDelay(wait_ticks);
            continue;
        }
        uint8_t byte = 0U;
        int count = usb_serial_jtag_read_bytes(&byte, 1U, wait_ticks);
        uint32_t now_ms = (uint32_t)((uint64_t)esp_timer_get_time() / 1000U);
        pending = cap_protocol_feed(&protocol, count == 1 ? (int32_t)byte : -1,
                                    now_ms, reply, sizeof(reply));
        sent = 0U;
    }
}
