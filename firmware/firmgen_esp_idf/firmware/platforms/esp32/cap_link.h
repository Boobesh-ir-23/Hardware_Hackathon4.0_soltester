/* ESP32-S3 USB Serial/JTAG command link & static worker/heartbeat tasks.
 * Keeps RX live during blocking moves/measurements so any non-CR/LF byte aborts.
 */
#ifndef CAP_LINK_H
#define CAP_LINK_H

#include <stdbool.h>

#ifdef __cplusplus
extern "C" {
#endif

/** @brief Starts heartbeat, initializes motion/servo/touch, and owns USB Serial/JTAG.
 *  @note Runs forever on success; returns on startup failure.
 */
void cap_link_run(void);

/** @brief Formatted write to the exclusive USB Serial/JTAG protocol stream. */
void cap_link_printf(const char *fmt, ...);

/** @brief True if an abort byte was received while a command is executing. */
bool cap_link_has_stop(void);

/** @brief Atomically returns and clears the stop flag. */
bool cap_link_consume_stop(void);

#ifdef __cplusplus
}
#endif

#endif /* CAP_LINK_H */
