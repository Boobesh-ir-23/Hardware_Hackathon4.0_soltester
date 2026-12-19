/* ESP32-S3 TOUCH_PAD_NUM1 differential capacitance sensing driver. */
#include "cap_sensor.h"

#include "app_config.h"
#include "board.h"
#include "cap_link.h"
#include "cap_stats.h"
#include "motion_hw.h"
#include "servo_hw.h"

#include "driver/touch_sensor.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

#include <stdio.h>

static const touch_pad_t k_touch_ch = (touch_pad_t)BOARD_TOUCH_CHANNEL;
static char s_last_reply[APP_CAP90_REPLY_BYTES];
static uint32_t s_last_end_ms = 0U;
static bool s_has_end = false;

static void delay_ms(uint32_t ms)
{
    TickType_t ticks = pdMS_TO_TICKS(ms);
    if (ticks == 0U)
    {
        ticks = 1U;
    }
    vTaskDelay(ticks);
}

static uint32_t now_ms(void)
{
    return (uint32_t)((uint64_t)esp_timer_get_time() / 1000ULL);
}

bool cap_sensor_init(void)
{
    if (touch_pad_init() != ESP_OK)
    {
        return false;
    }
    if (touch_pad_config(k_touch_ch) != ESP_OK)
    {
        return false;
    }
    touch_pad_denoise_t dn = {
        .grade = TOUCH_PAD_DENOISE_BIT4,
        .cap_level = TOUCH_PAD_DENOISE_CAP_L4,
    };
    if (touch_pad_denoise_set_config(&dn) != ESP_OK)
    {
        return false;
    }
    if (touch_pad_denoise_enable() != ESP_OK)
    {
        return false;
    }
    if (touch_pad_set_fsm_mode(TOUCH_FSM_MODE_TIMER) != ESP_OK)
    {
        return false;
    }
    if (touch_pad_fsm_start() != ESP_OK)
    {
        return false;
    }
    delay_ms(APP_CAP_INIT_DELAY_MS);
    return true;
}

static cap_reading_t cap_sample(void)
{
    cap_stats_t st;
    cap_stats_reset(&st);
    for (uint32_t i = 0U; i < APP_CAP_SAMPLES; ++i)
    {
        uint32_t v = 0U;
        (void)touch_pad_read_raw_data(k_touch_ch, &v);
        cap_stats_push(&st, v);
        delay_ms(APP_CAP_GAP_MS);
    }
    return cap_stats_finish(&st);
}

/* Identical readings mean the FSM stopped (e.g., probe shorted to GND): restart once. */
static cap_reading_t cap_read(void)
{
    cap_reading_t r = cap_sample();
    if (!r.frozen)
    {
        return r;
    }
    (void)touch_pad_fsm_stop();
    (void)touch_pad_fsm_start();
    delay_ms(APP_CAP_RESTART_DELAY_MS);
    return cap_sample();
}

void cap_sensor_cmd_raw(void)
{
    cap_reading_t r = cap_read();
    cap_link_printf("RAW mean=%.2f sd=%.2f n=%u frozen=%d\n",
                    r.mean, r.sd, (unsigned)APP_CAP_SAMPLES, r.frozen ? 1 : 0);
}

void cap_sensor_cmd_cap(void)
{
    servo_hw_lift_if_down();
    delay_ms(APP_CAP_SETTLE_MS);
    cap_reading_t up = cap_read();
    servo_hw_to(APP_SERVO_DOWN_DEG);
    delay_ms(APP_CAP_SETTLE_MS);
    cap_reading_t dn = cap_read();
    servo_hw_to(APP_SERVO_UP_DEG);
    cap_link_printf("CAP hover=%.2f hoverSd=%.2f touch=%.2f touchSd=%.2f delta=%.2f frozen=%d\n",
                    up.mean, up.sd, dn.mean, dn.sd,
                    dn.mean - up.mean, (up.frozen || dn.frozen) ? 1 : 0);
}

void cap_sensor_cmd_last90(void)
{
    if (s_last_reply[0] != '\0')
    {
        cap_link_printf("%s\n", s_last_reply);
    }
    else
    {
        cap_link_printf("ERROR: no stored sample\n");
    }
}

static bool c90_interrupted(void)
{
    return cap_link_has_stop();
}

void cap_sensor_cmd_c90(unsigned long id)
{
    if ((id == 0UL) || !motion_hw_is_homed() ||
        (servo_hw_deg() != APP_SERVO_UP_DEG) || !motion_hw_switches_open())
    {
        cap_link_printf("ERROR: check home, limits and probe lift\n");
        return;
    }

    s_last_reply[0] = '\0';
    while (s_has_end && ((uint32_t)(now_ms() - s_last_end_ms) < APP_CAP90_COOLDOWN_MS))
    {
        if (c90_interrupted())
        {
            (void)cap_link_consume_stop();
            cap_link_printf("STOPPED\n");
            return;
        }
        delay_ms(2U);
    }

    delay_ms(APP_CAP_SETTLE_MS);
    cap_reading_t up = cap_read();
    if (up.frozen || c90_interrupted())
    {
        (void)cap_link_consume_stop();
        cap_link_printf("ERROR: aborted before drop\n");
        return;
    }

    bool abort = !servo_hw_step_deep_abortable(c90_interrupted);
    for (uint32_t i = 0U; (i < APP_CAP90_DWELL_TICKS) && !abort; ++i)
    {
        delay_ms(APP_CAP90_DWELL_MS);
        abort = c90_interrupted();
    }
    cap_reading_t dn = {0.0f, 0.0f, true};
    if (!abort)
    {
        dn = cap_sample();
    }

    /* Lift back immediately before emitting any serial output. */
    servo_hw_to(APP_SERVO_UP_DEG);
    s_last_end_ms = now_ms();
    s_has_end = true;

    if (abort || c90_interrupted())
    {
        (void)cap_link_consume_stop();
        cap_link_printf("STOPPED after lift\n");
        return;
    }

    snprintf(s_last_reply, sizeof(s_last_reply),
             "CAP id=%lu angle=-90 servo=%d hover=%.2f hoverSd=%.2f touch=%.2f touchSd=%.2f delta=%.2f frozen=%d",
             id, servo_hw_deg(), up.mean, up.sd, dn.mean, dn.sd,
             dn.mean - up.mean, dn.frozen ? 1 : 0);
    cap_link_printf("%s\n", s_last_reply);
}
