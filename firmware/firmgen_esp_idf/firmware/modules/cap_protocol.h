/* Portable CAP90 command framing and parser; caller owns all storage and time.
 * Vendor-free, zero heap allocation, host-testable.
 */
#ifndef CAP_PROTOCOL_H
#define CAP_PROTOCOL_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "app_config.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef enum
{
    CAP_CMD_NONE = 0,
    CAP_CMD_HOME_BOTH,      /* h */
    CAP_CMD_HOME_X,         /* 1 */
    CAP_CMD_HOME_Y,         /* 2 */
    CAP_CMD_SWITCHES,       /* s */
    CAP_CMD_JOG_X_POS,      /* x (+5 mm) */
    CAP_CMD_JOG_X_NEG,      /* X (-5 mm) */
    CAP_CMD_JOG_Y_POS,      /* y (+5 mm) */
    CAP_CMD_JOG_Y_NEG,      /* Y (-5 mm) */
    CAP_CMD_SERVO_UP,       /* u */
    CAP_CMD_SERVO_DOWN,     /* d */
    CAP_CMD_SERVO_PLUS,     /* + (+5 deg) */
    CAP_CMD_SERVO_MINUS,    /* - (-5 deg) */
    CAP_CMD_SERVO_ANGLE,    /* a */
    CAP_CMD_POS,            /* p */
    CAP_CMD_STATE,          /* ? */
    CAP_CMD_CAP,            /* c */
    CAP_CMD_RAW,            /* r */
    CAP_CMD_FEATURES,       /* features */
    CAP_CMD_LAST90,         /* last90 */
    CAP_CMD_C90,            /* c90 <id> */
    CAP_CMD_CRUISE,         /* v<300..900> */
    CAP_CMD_RUN,            /* run */
    CAP_CMD_ONCE,           /* once */
    CAP_CMD_MOVE_XY,        /* X,Y */
    CAP_CMD_BAD_XY,         /* malformed X,Y */
    CAP_CMD_UNKNOWN
} cap_cmd_kind_t;

typedef struct
{
    cap_cmd_kind_t kind;
    char raw[APP_PROTOCOL_LINE_BYTES];
    float x;
    float y;
    unsigned long id;
    long cruise_hz;
    bool cruise_valid;
} cap_cmd_t;

typedef struct
{
    char line[APP_PROTOCOL_LINE_BYTES];
    size_t length;
    uint32_t last_byte_ms;
    bool discard_line;
} cap_line_buf_t;

/** @brief Initializes a caller-owned line accumulator. */
void cap_line_buf_init(cap_line_buf_t *buf);

/** @brief Feeds one byte (0..255) or polls idle timeout (-1).
 *  @param[out] out_line Receives NUL-terminated trimmed line when returning true.
 *  @param[in] out_cap Must be >= APP_PROTOCOL_LINE_BYTES.
 *  @return true when one complete non-empty line is ready to execute.
 */
bool cap_line_buf_feed(cap_line_buf_t *buf, int32_t byte, uint32_t now_ms,
                       char *out_line, size_t out_cap);

/** @brief Parses a trimmed command line into a strongly typed cap_cmd_t. */
cap_cmd_t cap_protocol_parse(const char *trimmed_line);

#ifdef __cplusplus
}
#endif

#endif /* CAP_PROTOCOL_H */
