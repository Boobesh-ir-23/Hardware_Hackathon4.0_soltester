/* Glyph S3 bare PCB tester configuration (APP_* values for FirmGen topology). */
#ifndef APP_CONFIG_H
#define APP_CONFIG_H

/* ---- Host link & protocol buffers (static; FG-MEM-006) ---- */
#define APP_LINK_RX_BYTES        (512U)
#define APP_LINK_TX_BYTES        (1024U)
#define APP_LINK_POLL_MS         (10U)
#define APP_LINK_LED_STACK_BYTES (3072U)
#define APP_LINK_CMD_STACK_BYTES (6144U)
#define APP_PROTOCOL_LINE_BYTES  (256U)
#define APP_PROTOCOL_REPLY_BYTES (512U)
#define APP_PROTOCOL_IDLE_MS     (2000U)

/* ---- Status LED (active-high) ---- */
#define APP_LED_GPIO             (21)
#define APP_LED_HALF_PERIOD_MS   (500U)

/* ---- Stepper motor drivers (ULN2003 IN1..IN4) & home switches ---- */
#define APP_X_IN1_GPIO           (13)
#define APP_X_IN2_GPIO           (14)
#define APP_X_IN3_GPIO           (15)
#define APP_X_IN4_GPIO           (16)
#define APP_Y_IN1_GPIO           (9)
#define APP_Y_IN2_GPIO           (10)
#define APP_Y_IN3_GPIO           (17)
#define APP_Y_IN4_GPIO           (18)
#define APP_HOME_X_GPIO          (6)
#define APP_HOME_Y_GPIO          (7)
#define APP_HOME_DIR_X           (-1)
#define APP_HOME_DIR_Y           (-1)

/* ---- Measured motion calibration (Firmware-CapTest) ---- */
#define APP_STEPS_MM_X           (78.1f)
#define APP_STEPS_MM_Y           (72.08f)
#define APP_X_MAX_MM             (93.0f)
#define APP_Y_MAX_MM             (100.0f)
#define APP_INPUT_UNIT_MM        (1.0f)
#define APP_MAX_TRAVEL_MM        (120.0f)
#define APP_ROUTE_EDGE_MM        (90)
#define APP_FAST_STEP_US         (2000U)
#define APP_SLOW_STEP_US         (4000U)
#define APP_START_HZ             (300)
#define APP_CRUISE_HZ_DEFAULT    (700)
#define APP_CRUISE_HZ_MIN        (300)
#define APP_CRUISE_HZ_MAX        (900)
#define APP_ACCEL_HZ_S           (1800)

/* ---- MG90S probe servo (LEDC 50 Hz, 14-bit) ---- */
#define APP_SERVO_GPIO           (8)
#define APP_SERVO_HOME_US        (1305)
#define APP_SERVO_US_PER_DEG     (11.111f)
#define APP_SERVO_UP_DEG         (40)
#define APP_SERVO_DOWN_DEG       (-79)
#define APP_SERVO_MIN_DEG        (-79)
#define APP_SERVO_MAX_DEG        (40)
#define APP_SERVO_DEEP_DEG       (-90)
#define APP_SERVO_STEP_MS        (4U)
#define APP_SERVO_LEDC_FREQ_HZ   (50U)
#define APP_SERVO_LEDC_BITS      (14U)
#define APP_SERVO_FRAME_US       (20000U)
/* Set to 1 to turn off PWM duty between moves (reduces holding heat/buzz). */
#define APP_SERVO_DISABLE_PWM_WHEN_IDLE (0)
/* Safety pulse clamp (us). Lowered to 280 us so experimental c90 (-90 deg ~305 us)
 * fits; verify actual MG90S travel/datasheet (typical 500-2500 us) before powered runs. */
#define APP_SERVO_PULSE_MIN_US   (280)
#define APP_SERVO_PULSE_MAX_US   (2500)

/* ---- Differential capacitance sensing (TOUCH_PAD_NUM1 = GPIO1) ---- */
#define APP_TOUCH_GPIO           (1)
#define APP_TOUCH_CHANNEL        (1)
#define APP_CAP_INIT_DELAY_MS    (60U)
#define APP_CAP_RESTART_DELAY_MS (80U)
#define APP_CAP_SAMPLES          (50U)
#define APP_CAP_GAP_MS           (3U)
#define APP_CAP_SETTLE_MS        (200U)
#define APP_CAP90_COOLDOWN_MS    (500U)
#define APP_CAP90_DWELL_TICKS    (40U)
#define APP_CAP90_DWELL_MS       (4U)
#define APP_CAP90_REPLY_BYTES    (220U)

/* ---- Retained bench constants (inactive; kept so motor_bench/servo_bench compile) ---- */
#define APP_SERVO_ONLY           (0)
#define APP_SERVO_INITIAL_US     (1500U)
#define APP_SERVO_STROKE_US      (1750U)
#define APP_SERVO_TRAVEL_US      (1000000U)
#define APP_SERVO_DWELL_US       (1000000U)
#define APP_SERVO_STARTUP_US     (2000000U)
#define APP_MOTOR_STEPS_PER_REV  (4096U)
#define APP_MOTOR_REVOLUTIONS    (5U)
#define APP_MOTOR_SLOW_US        (10000U)
#define APP_MOTOR_FAST_US        (1465U)
#define APP_MOTOR_RAMP_STEPS     (512U)
#define APP_MOTOR_DWELL_US       (250000U)
#define APP_MOTOR_STARTUP_US     (2000000U)
#define APP_LIMIT_POLL_US        (1000U)
#define APP_LIMIT_RELEASE_US     (20000U)

#endif /* APP_CONFIG_H */
