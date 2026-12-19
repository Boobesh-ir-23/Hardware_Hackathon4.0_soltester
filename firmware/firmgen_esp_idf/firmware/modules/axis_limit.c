/* Immediate NC-open inhibition and continuously closed release qualification. */
#include "axis_limit.h"
#include <stddef.h>
#include "app_config.h"

bool axis_limit_update(axis_limit_t *state, bool is_open, uint32_t now_us)
{
    if (state == NULL)
    {
        return false;
    }
    if (is_open)
    {
        state->running = false;
        state->qualifying = false;
    }
    else if (!state->running)
    {
        if (!state->qualifying)
        {
            state->low_since_us = now_us;
            state->qualifying = true;
        }
        if ((uint32_t)(now_us - state->low_since_us) >= APP_LIMIT_RELEASE_US)
        {
            state->running = true;
        }
    }
    return state->running;
}
