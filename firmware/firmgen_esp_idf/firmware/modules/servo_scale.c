/* Pure-C servo angle/pulse/duty math matching Firmware-CapTest scale. */
#include "servo_scale.h"
#include "app_config.h"

int servo_scale_clamp_manual(int deg)
{
    if (deg < APP_SERVO_MIN_DEG)
    {
        return APP_SERVO_MIN_DEG;
    }
    if (deg > APP_SERVO_MAX_DEG)
    {
        return APP_SERVO_MAX_DEG;
    }
    return deg;
}

int servo_scale_deg_to_us(int deg)
{
    int us = (int)((float)APP_SERVO_HOME_US + ((float)deg * APP_SERVO_US_PER_DEG));
    if (us < APP_SERVO_PULSE_MIN_US)
    {
        us = APP_SERVO_PULSE_MIN_US;
    }
    if (us > APP_SERVO_PULSE_MAX_US)
    {
        us = APP_SERVO_PULSE_MAX_US;
    }
    return us;
}

uint32_t servo_scale_deg_to_duty(int deg)
{
    int us = servo_scale_deg_to_us(deg);
    uint32_t full = 1UL << APP_SERVO_LEDC_BITS;
    return ((uint32_t)us * full) / APP_SERVO_FRAME_US;
}
