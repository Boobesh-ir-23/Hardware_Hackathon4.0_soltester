/* Portable CAP90 command framing and state; caller owns all storage and time. */
#ifndef CAP_PROTOCOL_H
#define CAP_PROTOCOL_H
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include "app_config.h"

typedef struct
{
    char line[APP_PROTOCOL_LINE_BYTES];
    size_t length;
    uint32_t last_byte_ms;
    bool discard_line;
    bool homed;
    bool stop_requested;
    bool operation_active;
    int32_t x_um;
    int32_t y_um;
    int32_t servo_deg;
    uint32_t cruise_hz;
} cap_protocol_t;

/** @brief Initializes caller-owned state to unhomed, zero position, servo 40, cruise 700.
 * @param[out] state Borrowed state; NULL is ignored. No hardware is driven.
 * @note Non-blocking; caller must serialize all access, including operation_active.
 */
void cap_protocol_init(cap_protocol_t *state);

/** @brief Consumes a byte or polls the 2000 ms idle deadline and formats a complete reply.
 * @param[in,out] state Borrowed single-owner state; NULL returns zero.
 * @param[in] byte Byte 0..255, or -1 to poll without receiving a byte.
 * @param[in] now_ms Wrapping 32-bit milliseconds; poll intervals must be below 2^31 ms.
 * @param[out] reply Borrowed output buffer, valid during the call only.
 * @param[in] capacity Must be at least APP_PROTOCOL_REPLY_BYTES; otherwise no state changes.
 * @return Reply byte count excluding NUL, or zero when no command executes or arguments invalid.
 * @note Non-blocking, allocation-free. Caller must transmit returned bytes before reusing reply.
 * Active-operation bytes except CR/LF request stop and are discarded, never queued.
 */
size_t cap_protocol_feed(cap_protocol_t *state, int32_t byte, uint32_t now_ms,
                         char *reply, size_t capacity);
#endif
