/* Glyph S3 bring-up orchestration; no motor or servo initialization. */
#include "app.h"
#include "cap_link.h"

void app_start(void)
{
    cap_link_run();
}
