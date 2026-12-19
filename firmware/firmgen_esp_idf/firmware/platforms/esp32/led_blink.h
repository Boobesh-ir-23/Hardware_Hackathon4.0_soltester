/* Blocking platform runner owning the onboard green LED GPIO. */
#ifndef LED_BLINK_H
#define LED_BLINK_H

/**
 * @brief Configures the green LED inactive, then alternates ON and OFF.
 * @pre Call once from application task context, never from an ISR.
 * @note Returns only if GPIO initialization or a write fails; failure is logged.
 * @note Blocks indefinitely during normal operation, yielding between writes.
 */
void led_blink_run(void);

#endif
