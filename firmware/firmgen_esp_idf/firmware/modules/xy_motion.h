/* Pure-C X/Y calibration, half-step sequence, and Bresenham/ramp math.
 * Vendor-free, zero heap allocation, host-testable.
 */
#ifndef XY_MOTION_H
#define XY_MOTION_H

#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/** @brief Piecewise-linear map from grid X (mm) to raw commanded X (mm).
 *  @return Mapped raw X in mm, or NAN when outside [0, 93].
 */
float xy_raw_x_mm(float target_grid_x);

/** @brief Piecewise-linear map from raw commanded X (mm) to grid X (mm).
 *  @return Mapped grid X in mm, or NAN when outside [0, 90].
 */
float xy_grid_x_mm(float raw_x);

/** @brief Half-steps per mm for axis 'X' or 'Y'. */
float xy_steps_per_mm(char axis);

/** @brief Rounded half-steps for mm distance on axis 'X' or 'Y'. */
long xy_mm_to_steps(char axis, float mm);

/** @brief Advances half-step phase (0..7) by direction (+1/-1 or any signed int). */
int xy_next_phase(int current_phase, int direction);

/** @brief Returns 4 coil levels (IN1..IN4, each 0 or 1) for half-step phase (0..7). */
const uint8_t *xy_coil_pattern(int phase);

/** @brief Ramp step count needed to accelerate from start_hz to cruise_hz at accel_hz_s. */
long xy_ramp_steps(int start_hz, int cruise_hz, int accel_hz_s);

/** @brief Step rate (Hz) at tick index i of total ticks with trapezoidal/triangular ramp. */
int xy_tick_rate_hz(long i, long ticks, int start_hz, int cruise_hz, int accel_hz_s);

/** @brief True when (xmm, ymm) is finite and inside [0..X_MAX_MM, 0..Y_MAX_MM]. */
bool xy_in_bounds(float xmm, float ymm);

#ifdef __cplusplus
}
#endif

#endif /* XY_MOTION_H */
