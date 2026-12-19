/* Pure-C X/Y calibration, half-step sequence, and Bresenham/ramp math. */
#include "xy_motion.h"
#include "app_config.h"

#include <math.h>
#include <stddef.h>

/* Measured command vs grid readings (mm). Keep strictly increasing. */
static const float k_command_x[] = {0.0f, 20.0f, 30.0f, 40.0f, 50.0f, 60.0f, 70.0f, 80.0f, 90.0f};
static const float k_grid_x[]    = {0.0f, 20.0f, 31.0f, 42.0f, 52.0f, 63.0f, 73.0f, 83.0f, 93.0f};

#define LAST_X_IDX ((int)(sizeof(k_grid_x) / sizeof(k_grid_x[0])) - 1)

static const uint8_t k_half_step_seq[8][4] = {
    {1, 0, 0, 0},
    {1, 1, 0, 0},
    {0, 1, 0, 0},
    {0, 1, 1, 0},
    {0, 0, 1, 0},
    {0, 0, 1, 1},
    {0, 0, 0, 1},
    {1, 0, 0, 1},
};

static float interpolate_x(float v, const float *from, const float *to)
{
    if (!isfinite(v) || (v < 0.0f) || (v > from[LAST_X_IDX]))
    {
        return NAN;
    }
    for (int i = 1; i <= LAST_X_IDX; ++i)
    {
        if (v <= from[i])
        {
            float frac = (v - from[i - 1]) / (from[i] - from[i - 1]);
            return to[i - 1] + frac * (to[i] - to[i - 1]);
        }
    }
    return NAN;
}

float xy_raw_x_mm(float target_grid_x)
{
    return interpolate_x(target_grid_x, k_grid_x, k_command_x);
}

float xy_grid_x_mm(float raw_x)
{
    return interpolate_x(raw_x, k_command_x, k_grid_x);
}

float xy_steps_per_mm(char axis)
{
    return (axis == 'X') ? APP_STEPS_MM_X : APP_STEPS_MM_Y;
}

long xy_mm_to_steps(char axis, float mm)
{
    return lroundf(mm * xy_steps_per_mm(axis));
}

int xy_next_phase(int current_phase, int direction)
{
    int p = (current_phase + direction) % 8;
    return (p < 0) ? (p + 8) : p;
}

const uint8_t *xy_coil_pattern(int phase)
{
    int p = phase % 8;
    if (p < 0)
    {
        p += 8;
    }
    return k_half_step_seq[p];
}

long xy_ramp_steps(int start_hz, int cruise_hz, int accel_hz_s)
{
    if ((accel_hz_s <= 0) || (cruise_hz <= start_hz))
    {
        return 0L;
    }
    long num = ((long)cruise_hz * (long)cruise_hz) - ((long)start_hz * (long)start_hz);
    return num / (2L * (long)accel_hz_s);
}

int xy_tick_rate_hz(long i, long ticks, int start_hz, int cruise_hz, int accel_hz_s)
{
    if (ticks <= 0L)
    {
        return start_hz;
    }
    long ramp = xy_ramp_steps(start_hz, cruise_hz, accel_hz_s);
    long rem = ticks - 1L - i;
    long d = (i < rem) ? i : rem;
    if (d < 0L)
    {
        d = 0L;
    }
    if (d >= ramp)
    {
        return cruise_hz;
    }
    float v = sqrtf((float)((long)start_hz * (long)start_hz) + (float)(2L * (long)accel_hz_s * d));
    int hz = (int)v;
    return (hz < 1) ? 1 : hz;
}

bool xy_in_bounds(float xmm, float ymm)
{
    return isfinite(xmm) && isfinite(ymm) &&
           (xmm >= 0.0f) && (xmm <= APP_X_MAX_MM) &&
           (ymm >= 0.0f) && (ymm <= APP_Y_MAX_MM);
}
