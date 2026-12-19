/* Pure-C CAP90 command framing and parser; zero heap, vendor-free. */
#include "cap_protocol.h"

#include <stdlib.h>
#include <string.h>

static bool is_ascii_ws(char c)
{
    return (c == ' ') || (c == '\t') || (c == '\r') ||
           (c == '\n') || (c == '\v') || (c == '\f');
}

void cap_line_buf_init(cap_line_buf_t *buf)
{
    if (buf == NULL)
    {
        return;
    }
    memset(buf, 0, sizeof(*buf));
}

static bool finalize_line(cap_line_buf_t *buf, char *out_line, size_t out_cap)
{
    size_t begin = 0U;
    size_t end = buf->length;
    while ((begin < end) && is_ascii_ws(buf->line[begin]))
    {
        begin++;
    }
    while ((end > begin) && is_ascii_ws(buf->line[end - 1U]))
    {
        end--;
    }
    buf->length = 0U;
    buf->discard_line = false;
    if (begin == end)
    {
        return false;
    }
    size_t len = end - begin;
    if (len >= out_cap)
    {
        return false;
    }
    memcpy(out_line, &buf->line[begin], len);
    out_line[len] = '\0';
    return true;
}

bool cap_line_buf_feed(cap_line_buf_t *buf, int32_t byte, uint32_t now_ms,
                       char *out_line, size_t out_cap)
{
    if ((buf == NULL) || (out_line == NULL) || (out_cap < APP_PROTOCOL_LINE_BYTES) ||
        (byte < -1) || (byte > 255))
    {
        return false;
    }

    if (byte >= 0)
    {
        buf->last_byte_ms = now_ms;
        if (byte == '\n')
        {
            if (buf->discard_line)
            {
                buf->length = 0U;
                buf->discard_line = false;
                return false;
            }
            return finalize_line(buf, out_line, out_cap);
        }
        if (byte == '\r')
        {
            return false;
        }
        if (!buf->discard_line)
        {
            if ((byte == 0) || ((byte < 32) && !is_ascii_ws((char)byte)) || (byte > 126) ||
                (buf->length >= (APP_PROTOCOL_LINE_BYTES - 1U)))
            {
                buf->discard_line = true;
            }
            else
            {
                buf->line[buf->length++] = (char)byte;
            }
        }
        return false;
    }

    if ((buf->length > 0U) && !buf->discard_line &&
        ((uint32_t)(now_ms - buf->last_byte_ms) >= APP_PROTOCOL_IDLE_MS))
    {
        return finalize_line(buf, out_line, out_cap);
    }
    if (buf->discard_line && ((uint32_t)(now_ms - buf->last_byte_ms) >= APP_PROTOCOL_IDLE_MS))
    {
        buf->length = 0U;
        buf->discard_line = false;
    }
    return false;
}

cap_cmd_t cap_protocol_parse(const char *trimmed_line)
{
    cap_cmd_t cmd;
    memset(&cmd, 0, sizeof(cmd));
    cmd.kind = CAP_CMD_UNKNOWN;
    if ((trimmed_line == NULL) || (trimmed_line[0] == '\0'))
    {
        cmd.kind = CAP_CMD_NONE;
        return cmd;
    }

    size_t len = strlen(trimmed_line);
    if (len >= sizeof(cmd.raw))
    {
        len = sizeof(cmd.raw) - 1U;
    }
    memcpy(cmd.raw, trimmed_line, len);
    cmd.raw[len] = '\0';

    const char *s = cmd.raw;

    if (strcmp(s, "run") == 0)
    {
        cmd.kind = CAP_CMD_RUN;
        return cmd;
    }
    if (strcmp(s, "once") == 0)
    {
        cmd.kind = CAP_CMD_ONCE;
        return cmd;
    }
    if (s[0] == 'v')
    {
        cmd.kind = CAP_CMD_CRUISE;
        char *end = NULL;
        long hz = strtol(s + 1, &end, 10);
        if ((s[1] != '\0') && (end != NULL) && (*end == '\0') &&
            (hz >= APP_CRUISE_HZ_MIN) && (hz <= APP_CRUISE_HZ_MAX))
        {
            cmd.cruise_hz = hz;
            cmd.cruise_valid = true;
        }
        return cmd;
    }

    const char *comma = strchr(s, ',');
    if (comma != NULL)
    {
        char *end = NULL;
        float x = strtof(s, &end);
        if ((end == s) || (end != comma))
        {
            cmd.kind = CAP_CMD_BAD_XY;
            return cmd;
        }
        const char *ys = end + 1;
        float y = strtof(ys, &end);
        if ((end == ys) || (*end != '\0'))
        {
            cmd.kind = CAP_CMD_BAD_XY;
            return cmd;
        }
        cmd.kind = CAP_CMD_MOVE_XY;
        cmd.x = x;
        cmd.y = y;
        return cmd;
    }

    if (strcmp(s, "h") == 0)         { cmd.kind = CAP_CMD_HOME_BOTH; }
    else if (strcmp(s, "1") == 0)    { cmd.kind = CAP_CMD_HOME_X; }
    else if (strcmp(s, "2") == 0)    { cmd.kind = CAP_CMD_HOME_Y; }
    else if (strcmp(s, "s") == 0)    { cmd.kind = CAP_CMD_SWITCHES; }
    else if (strcmp(s, "x") == 0)    { cmd.kind = CAP_CMD_JOG_X_POS; }
    else if (strcmp(s, "X") == 0)    { cmd.kind = CAP_CMD_JOG_X_NEG; }
    else if (strcmp(s, "y") == 0)    { cmd.kind = CAP_CMD_JOG_Y_POS; }
    else if (strcmp(s, "Y") == 0)    { cmd.kind = CAP_CMD_JOG_Y_NEG; }
    else if (strcmp(s, "u") == 0)    { cmd.kind = CAP_CMD_SERVO_UP; }
    else if (strcmp(s, "d") == 0)    { cmd.kind = CAP_CMD_SERVO_DOWN; }
    else if (strcmp(s, "+") == 0)    { cmd.kind = CAP_CMD_SERVO_PLUS; }
    else if (strcmp(s, "-") == 0)    { cmd.kind = CAP_CMD_SERVO_MINUS; }
    else if (strcmp(s, "a") == 0)    { cmd.kind = CAP_CMD_SERVO_ANGLE; }
    else if (strcmp(s, "p") == 0)    { cmd.kind = CAP_CMD_POS; }
    else if (strcmp(s, "c") == 0)    { cmd.kind = CAP_CMD_CAP; }
    else if (strcmp(s, "features") == 0) { cmd.kind = CAP_CMD_FEATURES; }
    else if (strcmp(s, "last90") == 0)   { cmd.kind = CAP_CMD_LAST90; }
    else if (strncmp(s, "c90 ", 4) == 0)
    {
        cmd.kind = CAP_CMD_C90;
        cmd.id = strtoul(s + 4, NULL, 10);
    }
    else if (strcmp(s, "r") == 0)    { cmd.kind = CAP_CMD_RAW; }
    else if (strcmp(s, "?") == 0)    { cmd.kind = CAP_CMD_STATE; }

    return cmd;
}
