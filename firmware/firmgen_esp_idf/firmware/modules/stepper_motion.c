/* Half-step phase continuity and bounded per-leg acceleration policy. */
#include "stepper_motion.h"
#include <stddef.h>
#include "app_config.h"

#define MOTION_LEG_STEPS (APP_MOTOR_STEPS_PER_REV * APP_MOTOR_REVOLUTIONS)
_Static_assert(APP_MOTOR_RAMP_STEPS > 0U, "Ramp must be nonzero");
_Static_assert(MOTION_LEG_STEPS > (2U * APP_MOTOR_RAMP_STEPS), "Leg too short");
_Static_assert(APP_MOTOR_SLOW_US >= APP_MOTOR_FAST_US, "Invalid speed range");

uint8_t stepper_motion_advance(stepper_motion_t *motion)
{
    static const uint8_t phases[8] = {1U, 3U, 2U, 6U, 4U, 12U, 8U, 9U};
    if (motion == NULL)
    {
        return 0U;
    }
    motion->phase = (uint8_t)((motion->phase + (motion->reverse ? 7U : 1U)) % 8U);
    motion->completed_steps++;
    if (motion->completed_steps == MOTION_LEG_STEPS)
    {
        motion->completed_steps = 0U;
        motion->reverse = !motion->reverse;
    }
    return phases[motion->phase];
}

uint32_t stepper_motion_delay_us(const stepper_motion_t *motion)
{
    if (motion == NULL)
    {
        return 0U;
    }
    if (motion->completed_steps == 0U)
    {
        return APP_MOTOR_DWELL_US + APP_MOTOR_SLOW_US;
    }
    uint32_t ramp_position = motion->completed_steps;
    const uint32_t remaining = MOTION_LEG_STEPS - motion->completed_steps;
    if (remaining < ramp_position)
    {
        ramp_position = remaining;
    }
    if (ramp_position > APP_MOTOR_RAMP_STEPS)
    {
        ramp_position = APP_MOTOR_RAMP_STEPS;
    }
    return APP_MOTOR_SLOW_US -
        ((APP_MOTOR_SLOW_US - APP_MOTOR_FAST_US) * ramp_position / APP_MOTOR_RAMP_STEPS);
}
