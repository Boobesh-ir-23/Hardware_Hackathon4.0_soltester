/* Pure-C Welford mean/SD accumulator and frozen-sensor detector.
 * Vendor-free, zero heap allocation, host-testable.
 */
#ifndef CAP_STATS_H
#define CAP_STATS_H

#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct
{
    float mean;
    float sd;
    bool frozen;
} cap_reading_t;

typedef struct
{
    double m;
    double m2;
    uint32_t first;
    uint32_t count;
    bool frozen;
} cap_stats_t;

/** @brief Resets accumulator state before starting a sample window. */
void cap_stats_reset(cap_stats_t *st);

/** @brief Feeds one raw touch-sensor count sample. */
void cap_stats_push(cap_stats_t *st, uint32_t sample);

/** @brief Finalizes mean, sample SD, and frozen flag (all samples identical). */
cap_reading_t cap_stats_finish(const cap_stats_t *st);

#ifdef __cplusplus
}
#endif

#endif /* CAP_STATS_H */
