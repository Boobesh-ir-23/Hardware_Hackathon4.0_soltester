/* GPIO8 servo-only PWM runner; exclusively owns LEDC timer/channel zero. */
#ifndef SERVO_BENCH_H
#define SERVO_BENCH_H
/** @brief Runs repeated servo strokes after establishing stepper outputs inactive.
 * @pre Call once in application task context with the probe linkage detached.
 * @note Blocks, yielding between updates. Returns on any setup/PWM error;
 * attempts PWM disable with LOW idle. No servo feedback or force sensing exists.
 */
void servo_bench_run(void);
#endif
