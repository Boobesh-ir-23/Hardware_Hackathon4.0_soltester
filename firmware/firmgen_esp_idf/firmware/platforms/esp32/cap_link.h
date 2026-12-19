/* ESP32 USB command runner; owns transport and heartbeat task lifecycle. */
#ifndef CAP_LINK_H
#define CAP_LINK_H
/** @brief Runs CAP90 USB commands and independently starts the LED heartbeat.
 * @pre Call once from application task context.
 * @note Blocks forever on success; returns on startup failure. Driver allocations
 * occur once at installation. No movement or measurement is started.
 */
void cap_link_run(void);
#endif
