/* ESP32-S3 TOUCH_PAD_NUM1 differential capacitance sensing driver. */
#ifndef CAP_SENSOR_H
#define CAP_SENSOR_H

#include <stdbool.h>

#ifdef __cplusplus
extern "C" {
#endif

/** @brief Initializes TOUCH_PAD_NUM1 with BIT4/CAP_L4 denoise and timer FSM. */
bool cap_sensor_init(void);

/** @brief Executes `r`: prints `RAW mean=%.2f sd=%.2f n=50 frozen=%d`. */
void cap_sensor_cmd_raw(void);

/** @brief Executes `c`: hover read -> down -> settle -> touch read -> up -> prints CAP. */
void cap_sensor_cmd_cap(void);

/** @brief Executes `last90`: prints cached c90 reply or error string. */
void cap_sensor_cmd_last90(void);

/** @brief Executes `c90 <id>`: supervised -90 deg short drop with lift-before-print. */
void cap_sensor_cmd_c90(unsigned long id);

#ifdef __cplusplus
}
#endif

#endif /* CAP_SENSOR_H */
