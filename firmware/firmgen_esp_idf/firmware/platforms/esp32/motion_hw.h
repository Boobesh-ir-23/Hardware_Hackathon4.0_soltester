/* ESP32-S3 stepper & home limit switch driver for Glyph S3 bare PCB tester. */
#ifndef MOTION_HW_H
#define MOTION_HW_H

#include <stdbool.h>

#ifdef __cplusplus
extern "C" {
#endif

/** @brief Configures motor GPIOs LOW-first and home switches with pull-ups. */
bool motion_hw_init(void);

/** @brief De-energizes all stepper coils immediately (X and Y). */
void motion_hw_coils_off_all(void);

/** @brief True when X/Y limit switch ('X' or 'Y') reads active-LOW pressed. */
bool motion_hw_switch_pressed(char axis);

/** @brief Prints `X switch: PRESSED|open   Y switch: PRESSED|open`. */
void motion_hw_print_switches(void);

/** @brief Sets coordinated cruise speed (300..900 half steps/s). */
void motion_hw_set_cruise_hz(int hz);

/** @brief Current cruise speed (half steps/s). */
int motion_hw_cruise_hz(void);

/** @brief True when both axes are homed. */
bool motion_hw_is_homed(void);

/** @brief True when both X and Y switches currently read open. */
bool motion_hw_switches_open(void);

/** @brief Current target X/Y in mm (for relative jog commands x/X/y/Y). */
float motion_hw_target_x(void);
float motion_hw_target_y(void);

/** @brief Current estimated grid X/Y in mm (0 when axis is unhomed). */
float motion_hw_grid_x(void);
float motion_hw_grid_y(void);

/** @brief Prints current estimated grid position or unhomed message. */
void motion_hw_print_pos(void);

/** @brief Homes one axis ('X' or 'Y'). */
bool motion_hw_home_axis(char axis);

/** @brief Homes X then Y and prints position. */
bool motion_hw_home_both(void);

/** @brief Moves probe to grid coordinate (xmm, ymm) in mm. */
bool motion_hw_go_to(float xmm, float ymm);

/** @brief Runs diagonal/edge route once or continuously until stopped/limit. */
bool motion_hw_run_route(bool repeat);

#ifdef __cplusplus
}
#endif

#endif /* MOTION_HW_H */
