/* Portable elapsed-time servo trajectory; no hardware ownership. */
#ifndef SERVO_MOTION_H
#define SERVO_MOTION_H
#include <stdint.h>
/** @brief Computes repeating initial-dwell/outward/stroke-dwell/return trajectory.
 * @param[in] elapsed_us Microseconds since initial PWM command, before 64-bit wrap.
 * @return Commanded pulse width in microseconds, within configured endpoints.
 * @note Pure, nonblocking; actual angle requires calibration.
 */
uint32_t servo_motion_pulse_us(uint64_t elapsed_us);
#endif
