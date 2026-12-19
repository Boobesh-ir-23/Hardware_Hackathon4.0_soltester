/* Portable NC-contact release qualification; caller owns state and clock. */
#ifndef AXIS_LIMIT_H
#define AXIS_LIMIT_H
#include <stdbool.h>
#include <stdint.h>
typedef struct
{
    bool running;
    bool qualifying;
    uint32_t low_since_us;
} axis_limit_t;
/** @brief Inhibits immediately on HIGH; permits motion after stable LOW.
 * @param[in,out] state Zero-initialized, single-owner gate state; NULL inhibits.
 * @param[in] is_open true when the NC circuit reads HIGH.
 * @param[in] now_us Wrapping 32-bit microsecond clock, sampled at intervals below 2^31 us.
 * @return true if release qualified; false if inhibited.
 * @note Unsigned elapsed subtraction supports clock wrap; never blocks.
 */
bool axis_limit_update(axis_limit_t *state, bool is_open, uint32_t now_us);
#endif
