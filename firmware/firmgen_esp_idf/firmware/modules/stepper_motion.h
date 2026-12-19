/* Portable half-step sequencing; caller owns state and physical outputs. */
#ifndef STEPPER_MOTION_H
#define STEPPER_MOTION_H
#include <stdbool.h>
#include <stdint.h>
typedef struct
{
    uint32_t completed_steps;
    uint8_t phase;
    bool reverse;
} stepper_motion_t;
/** @brief Advances one half-step and updates direction at the leg boundary.
 * @param[in,out] motion Valid caller-owned state, initially zeroed.
 * @return Coil bit mask in IN1 through IN4 order, or zero for NULL.
 * @note Single owner only; performs no I/O and never blocks.
 */
uint8_t stepper_motion_advance(stepper_motion_t *motion);
/** @brief Calculates the next delay including reversal dwell.
 * @param[in] motion Valid state after a transition.
 * @return Microseconds until next transition; zero for NULL.
 */
uint32_t stepper_motion_delay_us(const stepper_motion_t *motion);
#endif
