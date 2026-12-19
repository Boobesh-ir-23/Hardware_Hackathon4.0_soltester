/* Pure-C Welford mean/SD accumulator and frozen-sensor detector. */
#include "cap_stats.h"

#include <math.h>
#include <stddef.h>

void cap_stats_reset(cap_stats_t *st)
{
    if (st == NULL)
    {
        return;
    }
    st->m = 0.0;
    st->m2 = 0.0;
    st->first = 0U;
    st->count = 0U;
    st->frozen = true;
}

void cap_stats_push(cap_stats_t *st, uint32_t sample)
{
    if (st == NULL)
    {
        return;
    }
    if (st->count == 0U)
    {
        st->first = sample;
    }
    else if (sample != st->first)
    {
        st->frozen = false;
    }
    st->count++;
    double d = (double)sample - st->m;
    st->m += d / (double)st->count;
    st->m2 += d * ((double)sample - st->m);
}

cap_reading_t cap_stats_finish(const cap_stats_t *st)
{
    cap_reading_t r = {0.0f, 0.0f, true};
    if ((st == NULL) || (st->count == 0U))
    {
        return r;
    }
    r.mean = (float)st->m;
    if (st->count > 1U)
    {
        r.sd = (float)sqrt(st->m2 / (double)(st->count - 1U));
    }
    else
    {
        r.sd = 0.0f;
    }
    r.frozen = st->frozen;
    return r;
}
