/* Allocation-free CAP90 parser; no transport or hardware ownership. */
#include "cap_protocol.h"
#include <string.h>

/* Append strings whose combined size is bounded by the public reply capacity. */
static void append(char *out, size_t *used, const char *text)
{
    size_t count = strlen(text);
    memcpy(&out[*used], text, count);
    *used += count;
    out[*used] = '\0';
}

/* Format unsigned decimal without libc stream initialization or heap use. */
static void number(char *out, size_t *used, uint32_t value, size_t width)
{
    char digits[10];
    size_t count = 0U;
    do
    {
        digits[count] = (char)('0' + (value % 10U));
        count++;
        value /= 10U;
    } while (value != 0U);
    while (width > count)
    {
        out[*used] = '0';
        (*used)++;
        width--;
    }
    while (count > 0U)
    {
        count--;
        out[*used] = digits[count];
        (*used)++;
    }
    out[*used] = '\0';
}

/* Signed micrometres to millimetres, with rounded hundredths when requested. */
static void position(char *out, size_t *used, int32_t um, bool hundredths)
{
    uint32_t magnitude = (um < 0) ? (uint32_t)(-(int64_t)um) : (uint32_t)um;
    uint32_t scale = hundredths ? 100U : 1000U;
    if (um < 0)
    {
        append(out, used, "-");
    }
    if (hundredths)
    {
        magnitude = (magnitude + 5U) / 10U;
    }
    number(out, used, magnitude / scale, 1U);
    append(out, used, ".");
    number(out, used, magnitude % scale, hundredths ? 2U : 3U);
}

/* ASCII whitespace only; locale-independent host framing. */
static bool whitespace(char byte)
{
    return (byte == ' ') || (byte == '\t') || (byte == '\r') ||
           (byte == '\n') || (byte == '\v') || (byte == '\f');
}

void cap_protocol_init(cap_protocol_t *state)
{
    if (state != NULL)
    {
        memset(state, 0, sizeof(*state));
        state->servo_deg = 40;
        state->cruise_hz = 700U;
    }
}

/* Execute exactly one trimmed command; only a valid cruise command mutates state. */
static size_t execute(cap_protocol_t *state, char *reply)
{
    size_t begin = 0U;
    size_t used = 0U;
    size_t end = state->length;
    while ((begin < end) && whitespace(state->line[begin]))
    {
        begin++;
    }
    while ((end > begin) && whitespace(state->line[end - 1U]))
    {
        end--;
    }
    state->line[end] = '\0';
    state->length = 0U;
    if (begin == end)
    {
        return 0U;
    }
    const char *command = &state->line[begin];
    append(reply, &used, "> ");
    append(reply, &used, command);
    append(reply, &used, "\n");
    if (strcmp(command, "features") == 0)
    {
        append(reply, &used, "CAP90 v1");
    }
    else if (strcmp(command, "a") == 0)
    {
        append(reply, &used, "Servo at ");
        number(reply, &used, (uint32_t)state->servo_deg, 1U);
        append(reply, &used, " deg");
    }
    else if (strcmp(command, "?") == 0)
    {
        append(reply, &used, state->homed ? "STATE homed=1 x=" : "STATE homed=0 x=");
        position(reply, &used, state->x_um, false);
        append(reply, &used, " y=");
        position(reply, &used, state->y_um, false);
        append(reply, &used, " servo=");
        number(reply, &used, (uint32_t)state->servo_deg, 1U);
    }
    else if (strcmp(command, "p") == 0)
    {
        if (!state->homed)
        {
            append(reply, &used, "X unknown, Y unknown. Send h before moving.");
        }
        else
        {
            append(reply, &used, "Estimated grid: X = ");
            position(reply, &used, state->x_um, true);
            append(reply, &used, " mm, Y = ");
            position(reply, &used, state->y_um, true);
            append(reply, &used, " mm");
        }
    }
    else if (command[0] == 'v')
    {
        uint32_t hz = 0U;
        bool valid = command[1] != '\0';
        for (size_t index = 1U; command[index] != '\0'; index++)
        {
            if ((command[index] < '0') || (command[index] > '9') || (hz > 900U))
            {
                valid = false;
                break;
            }
            hz = hz * 10U + (uint32_t)(command[index] - '0');
        }
        if (valid && (hz >= 300U) && (hz <= 900U))
        {
            state->cruise_hz = hz;
            append(reply, &used, "Cruise ");
            number(reply, &used, hz, 1U);
            append(reply, &used, " half steps/s");
        }
        else
        {
            append(reply, &used, "Use v300 through v900");
        }
    }
    else
    {
        append(reply, &used, "Unknown command");
    }
    append(reply, &used, "\n#DONE\n");
    return used;
}

size_t cap_protocol_feed(cap_protocol_t *state, int32_t byte, uint32_t now_ms,
                         char *reply, size_t capacity)
{
    if ((state == NULL) || (reply == NULL) || (capacity < APP_PROTOCOL_REPLY_BYTES) ||
        (byte < -1) || (byte > 255))
    {
        return 0U;
    }
    reply[0] = '\0';
    if (state->operation_active)
    {
        if ((byte >= 0) && (byte != '\r') && (byte != '\n'))
        {
            state->stop_requested = true;
        }
        state->length = 0U;
        state->discard_line = false;
        return 0U;
    }
    if (byte >= 0)
    {
        state->last_byte_ms = now_ms;
        if (byte == '\n')
        {
            if (!state->discard_line)
            {
                return execute(state, reply);
            }
            state->length = 0U;
            state->discard_line = false;
        }
        else if (!state->discard_line)
        {
            if ((byte == 0) || ((byte < 32) && !whitespace((char)byte)) || (byte > 126) ||
                (state->length >= (APP_PROTOCOL_LINE_BYTES - 1U)))
            {
                state->discard_line = true;
            }
            else
            {
                state->line[state->length] = (char)byte;
                state->length++;
            }
        }
    }
    else if ((uint32_t)(now_ms - state->last_byte_ms) >= APP_PROTOCOL_IDLE_MS)
    {
        if (!state->discard_line && (state->length > 0U))
        {
            return execute(state, reply);
        }
        state->length = 0U;
        state->discard_line = false;
    }
    return 0U;
}
