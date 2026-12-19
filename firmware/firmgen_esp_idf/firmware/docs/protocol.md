# CAP90 host-link contract

## Integration status
The portable parser in modules/cap_protocol.c/.h is wired through app_start to platforms/esp32/cap_link.c. Hardware verification of this revision is pending. No motion, measurement, or servo output is implemented. Host Website/serve.py, captest.html, captest.js and textserial.js were not inspected; compatibility is against the supplied text contract only.

User approved bounded startup allocation, superseding strict zero transport heap. FG-MEM-006 deviation: cap_link_run installs the public driver once with 512-byte RX and 1024-byte TX rings; SDK owns boot-lifetime driver/ring/interrupt resources, installation failure returns without command execution, and no recurring application allocations occur. Risk: startup exhaustion; mitigation: checked installation and fixed sizes. Application parser/reply buffers and heartbeat task storage are static. Application console is disabled and runtime ESP logs suppressed. ROM/reset and bootloader output must still be ignored until application readiness; no eFuses are changed. The heartbeat runs independently in a statically allocated task. Unsent reply bytes are retained, but ingress pauses during TX backpressure; hosts must serialize commands and await #DONE. Flooding beyond the SDK RX capacity is unsupported. No blocking move/measurement exists, and future asynchronous abort integration remains owed.

Historical audit: ESP-IDF v5.5's public buffered USB Serial/JTAG API accepts RX/TX sizes but no caller-owned buffers; installing that driver is not an approved allocation-free path. Its VFS nonblocking mode documents nonblocking reads but busy-waiting writes; allocation behavior has not been source-audited. No transport, log-routing or build dependency changes have been made for this milestone. Do not claim this module constitutes an operational USB link. Native USB's 115200 setting is a host nominal baud rate, not a UART divider.

## Portable seam
Caller statically owns cap_protocol_t and a 512-byte reply buffer. Initialize once, feed bytes 0..255 with wrapping uint32_t milliseconds, and poll with byte=-1. The single caller serializes access. Returned bytes must be transmitted before the next call. Poll at intervals below 2^31 ms. This API has no SDK, stdio, allocation or hardware dependency.

Lines hold at most 255 bytes before NUL. LF terminates; surrounding ASCII whitespace is trimmed, including CR for CRLF. Whitespace-only lines do not execute. Polling at elapsed >=2000 ms since the most recent byte executes a buffered nonempty line once. A later LF does not execute it again. Input bytes must be polled/drained promptly by the eventual adapter. Oversized, NUL-containing or non-ASCII lines are discarded through LF or idle timeout, without executing a prefix or emitting a reply. These malformed lines are outside executable commands.

Each executed command emits `> ` followed by the trimmed command and LF, its handler result and LF, then `#DONE` and LF. Case-sensitive single-token dispatch; `v` takes attached decimal digits only. No unsolicited startup or log output belongs on this future channel. ROM/reset/panic output isolation remains a separate hardware/configuration audit.

## Commands
Initial software state: homed=false, x=0 um, y=0 um, servo=40 degrees, cruise=700 half steps/s. These are command state only, not measured hardware positions or hardware health.

| Command | Result |
| --- | --- |
| features | CAP90 v1 |
| a | Servo at 40 deg |
| ? | STATE homed=0 x=0.000 y=0.000 servo=40 |
| p | X unknown, Y unknown. Send h before moving. |
| v300 through v900 | Cruise N half steps/s |
| invalid v payload/range | Use v300 through v900 |
| other | Unknown command |

Valid v changes cruise only; invalid v preserves state. No command homes or moves. If a future owner sets homed, p formats `Estimated grid: X = 0.00 mm, Y = 0.00 mm` using state coordinates. Positions are stored in signed micrometres; output uses millimetres.

Example exact transcript:
```
> features
CAP90 v1
#DONE
> ?
STATE homed=0 x=0.000 y=0.000 servo=40
#DONE
```

## Abort and future concurrency
While operation_active is true, feeding any byte other than CR/LF latches stop_requested and discards input. Polls and CR/LF do not latch stop. This is a pure single-owner seam, NOT an asynchronous stop implementation. No blocking operation exists yet. The eventual transport must remain serviced during blocking work and synchronize stop signaling; sharing this structure across tasks unsynchronized is forbidden. Sticky stop is cleared by initialization or an explicitly serialized future operation lifecycle.

## Unexecuted checks
Use Artifacts -> Unit Tests later: exact transcripts for all commands; empty/CRLF/whitespace; v299/300/301/899/900/901; empty, signed, embedded-space and extremely long numeric payloads; invalid command state preservation; 1999/2000/2001 ms idle boundaries and uint32 wrap; LF after timeout; line length 254/255/256; NUL/binary discard and recovery; NULL and small output buffers; repeated stop/CR/LF and active-operation discard. Hardware checks owed: exclusive clean protocol traffic, stalled-host/backpressure recovery, independent LED heartbeat, fresh reset/reconnect, real bridge integration and abort during future blocking operations. No tests have run for this module.
