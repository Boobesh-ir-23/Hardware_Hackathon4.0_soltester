/* ESP32-S3 USB Serial/JTAG command link & static worker/heartbeat tasks.
 * FG-MEM-006: all application buffers, tasks, and queues are statically allocated.
 * One-time bounded SDK allocations occur inside usb_serial_jtag_driver_install().
 */
#include "cap_link.h"

#include "app_config.h"
#include "cap_protocol.h"
#include "cap_sensor.h"
#include "led_blink.h"
#include "motion_hw.h"
#include "servo_hw.h"

#include "driver/usb_serial_jtag.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/task.h"

#include <stdarg.h>
#include <stdio.h>
#include <string.h>

static cap_line_buf_t s_line_buf;
static char s_pending_line[APP_PROTOCOL_LINE_BYTES];
static char s_exec_line[APP_PROTOCOL_LINE_BYTES];
static char s_tx_buf[APP_PROTOCOL_REPLY_BYTES];

static StaticTask_t s_led_tcb;
static StackType_t s_led_stack[APP_LINK_LED_STACK_BYTES / sizeof(StackType_t)];
static StaticTask_t s_cmd_tcb;
static StackType_t s_cmd_stack[APP_LINK_CMD_STACK_BYTES / sizeof(StackType_t)];

static StaticSemaphore_t s_cmd_sem_buf;
static SemaphoreHandle_t s_cmd_sem = NULL;
static StaticSemaphore_t s_tx_mux_buf;
static SemaphoreHandle_t s_tx_mux = NULL;

static volatile bool s_cmd_busy = false;
static volatile bool s_stop_flag = false;

static void heartbeat_task(void *arg)
{
    (void)arg;
    led_blink_run();
    vTaskDelete(NULL);
}

static void write_all(const char *data, size_t len)
{
    size_t sent = 0U;
    uint32_t waited_ms = 0U;
    while (sent < len)
    {
        int n = usb_serial_jtag_write_bytes(data + sent, len - sent, pdMS_TO_TICKS(10U));
        if (n > 0)
        {
            sent += (size_t)n;
            waited_ms = 0U;
        }
        else
        {
            waited_ms += 10U;
            if (waited_ms >= 200U)
            {
                break;
            }
            vTaskDelay(1U);
        }
    }
}

void cap_link_printf(const char *fmt, ...)
{
    if ((fmt == NULL) || (s_tx_mux == NULL))
    {
        return;
    }
    (void)xSemaphoreTake(s_tx_mux, portMAX_DELAY);
    va_list args;
    va_start(args, fmt);
    int n = vsnprintf(s_tx_buf, sizeof(s_tx_buf), fmt, args);
    va_end(args);
    if (n > 0)
    {
        size_t len = (size_t)n;
        if (len >= sizeof(s_tx_buf))
        {
            len = sizeof(s_tx_buf) - 1U;
        }
        write_all(s_tx_buf, len);
    }
    (void)xSemaphoreGive(s_tx_mux);
}

bool cap_link_has_stop(void)
{
    return s_stop_flag;
}

bool cap_link_consume_stop(void)
{
    bool was = s_stop_flag;
    s_stop_flag = false;
    return was;
}

static void dispatch_command(const cap_cmd_t *cmd)
{
    cap_link_printf("> %s\n", cmd->raw);
    switch (cmd->kind)
    {
    case CAP_CMD_HOME_BOTH:
        (void)motion_hw_home_both();
        break;
    case CAP_CMD_HOME_X:
        (void)motion_hw_home_axis('X');
        break;
    case CAP_CMD_HOME_Y:
        (void)motion_hw_home_axis('Y');
        break;
    case CAP_CMD_SWITCHES:
        motion_hw_print_switches();
        break;
    case CAP_CMD_JOG_X_POS:
        (void)motion_hw_go_to(motion_hw_target_x() + 5.0f, motion_hw_target_y());
        break;
    case CAP_CMD_JOG_X_NEG:
        (void)motion_hw_go_to(motion_hw_target_x() - 5.0f, motion_hw_target_y());
        break;
    case CAP_CMD_JOG_Y_POS:
        (void)motion_hw_go_to(motion_hw_target_x(), motion_hw_target_y() + 5.0f);
        break;
    case CAP_CMD_JOG_Y_NEG:
        (void)motion_hw_go_to(motion_hw_target_x(), motion_hw_target_y() - 5.0f);
        break;
    case CAP_CMD_SERVO_UP:
        servo_hw_to(APP_SERVO_UP_DEG);
        break;
    case CAP_CMD_SERVO_DOWN:
        servo_hw_to(APP_SERVO_DOWN_DEG);
        break;
    case CAP_CMD_SERVO_PLUS:
        servo_hw_to(servo_hw_deg() + 5);
        break;
    case CAP_CMD_SERVO_MINUS:
        servo_hw_to(servo_hw_deg() - 5);
        break;
    case CAP_CMD_SERVO_ANGLE:
        cap_link_printf("Servo at %d deg\n", servo_hw_deg());
        break;
    case CAP_CMD_POS:
        motion_hw_print_pos();
        break;
    case CAP_CMD_STATE:
        cap_link_printf("STATE homed=%d x=%.3f y=%.3f servo=%d\n",
                        motion_hw_is_homed() ? 1 : 0,
                        motion_hw_grid_x(),
                        motion_hw_grid_y(),
                        servo_hw_deg());
        break;
    case CAP_CMD_CAP:
        cap_sensor_cmd_cap();
        break;
    case CAP_CMD_RAW:
        cap_sensor_cmd_raw();
        break;
    case CAP_CMD_FEATURES:
        cap_link_printf("CAP90 v1\n");
        break;
    case CAP_CMD_LAST90:
        cap_sensor_cmd_last90();
        break;
    case CAP_CMD_C90:
        cap_sensor_cmd_c90(cmd->id);
        break;
    case CAP_CMD_CRUISE:
        if (cmd->cruise_valid)
        {
            motion_hw_set_cruise_hz((int)cmd->cruise_hz);
        }
        else
        {
            cap_link_printf("Use v%d through v%d\n", APP_CRUISE_HZ_MIN, APP_CRUISE_HZ_MAX);
        }
        cap_link_printf("Cruise %d half steps/s\n", motion_hw_cruise_hz());
        break;
    case CAP_CMD_RUN:
        (void)motion_hw_run_route(true);
        break;
    case CAP_CMD_ONCE:
        (void)motion_hw_run_route(false);
        break;
    case CAP_CMD_MOVE_XY:
        (void)motion_hw_go_to(cmd->x * APP_INPUT_UNIT_MM, cmd->y * APP_INPUT_UNIT_MM);
        break;
    case CAP_CMD_BAD_XY:
        cap_link_printf("Expected X,Y\n");
        break;
    case CAP_CMD_UNKNOWN:
    default:
        cap_link_printf("Unknown command\n");
        break;
    }
    cap_link_printf("#DONE\n");
}

static void cmd_worker_task(void *arg)
{
    (void)arg;
    for (;;)
    {
        if (xSemaphoreTake(s_cmd_sem, portMAX_DELAY) == pdTRUE)
        {
            cap_cmd_t cmd = cap_protocol_parse(s_exec_line);
            if (cmd.kind != CAP_CMD_NONE)
            {
                s_stop_flag = false;
                dispatch_command(&cmd);
            }
            s_cmd_busy = false;
        }
    }
}

void cap_link_run(void)
{
    esp_log_level_set("*", ESP_LOG_NONE);

    if (xTaskCreateStatic(heartbeat_task, "heartbeat",
                          (uint32_t)(sizeof(s_led_stack) / sizeof(StackType_t)),
                          NULL, 1U, s_led_stack, &s_led_tcb) == NULL)
    {
        return;
    }

    s_cmd_sem = xSemaphoreCreateBinaryStatic(&s_cmd_sem_buf);
    s_tx_mux = xSemaphoreCreateMutexStatic(&s_tx_mux_buf);
    if ((s_cmd_sem == NULL) || (s_tx_mux == NULL))
    {
        return;
    }

    usb_serial_jtag_driver_config_t cfg = {
        .rx_buffer_size = APP_LINK_RX_BYTES,
        .tx_buffer_size = APP_LINK_TX_BYTES,
    };
    if (usb_serial_jtag_driver_install(&cfg) != ESP_OK)
    {
        return;
    }

    (void)motion_hw_init();
    (void)servo_hw_init();
    (void)cap_sensor_init();
    cap_line_buf_init(&s_line_buf);

    if (xTaskCreateStatic(cmd_worker_task, "cap_cmd",
                          (uint32_t)(sizeof(s_cmd_stack) / sizeof(StackType_t)),
                          NULL, 2U, s_cmd_stack, &s_cmd_tcb) == NULL)
    {
        motion_hw_coils_off_all();
        return;
    }

    TickType_t wait_ticks = pdMS_TO_TICKS(APP_LINK_POLL_MS);
    if (wait_ticks == 0U)
    {
        wait_ticks = 1U;
    }

    for (;;)
    {
        uint8_t byte = 0U;
        int count = usb_serial_jtag_read_bytes(&byte, 1U, wait_ticks);
        uint32_t now_ms = (uint32_t)((uint64_t)esp_timer_get_time() / 1000ULL);

        if (s_cmd_busy)
        {
            /* Any non-CR/LF byte during active motion/measurement aborts immediately. */
            if ((count == 1) && (byte != '\r') && (byte != '\n'))
            {
                s_stop_flag = true;
            }
            continue;
        }

        if (cap_line_buf_feed(&s_line_buf, (count == 1) ? (int32_t)byte : -1,
                              now_ms, s_pending_line, sizeof(s_pending_line)))
        {
            memcpy(s_exec_line, s_pending_line, sizeof(s_exec_line));
            s_cmd_busy = true;
            (void)xSemaphoreGive(s_cmd_sem);
        }
    }
}
