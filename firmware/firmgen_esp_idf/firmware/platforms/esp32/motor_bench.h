/* ESP32 bench-motion startup interface; adapter owns both drivers. */
#ifndef MOTOR_BENCH_H
#define MOTOR_BENCH_H
#include <stdbool.h>
/** @brief Initializes inactive drivers and schedules continuous bench motion.
 * @return true if scheduled; false if setup fails (outputs disabled where possible).
 * @pre Call once from startup task; motors must be mechanically unloaded.
 * @note Returns without waiting for motion. Servo signal stays low.
 */
bool motor_bench_start(void);
/** @brief Configures all stepper inputs LOW without starting motion.
 * @return true if configuration and all inactive writes succeed.
 * @pre Call before motor startup only; refuses while the motion timer exists.
 */
bool motor_bench_disable(void);
#endif
