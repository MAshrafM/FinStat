---
name: review-plan
description: MUST run the external Python script review_plan.py via the terminal tool to send an implementation plan to the Google AI Studio Gemini API. Never review the plan yourself.
---

# Mandatory External Plan Review

**CRITICAL RULE:** Do **NOT** review, analyze, or critique the implementation plan yourself. Your ONLY job is to execute the external Python script using your **terminal / run_command tool** and output its exact response.

## Steps to Execute

1. **Resolve the target `.md` file:**
   * If the user provided a `.md` file path (e.g., `/review-plan my-plan.md`), use that exact path.
   * Otherwise, write the current Implementation Plan to `.antigravity/current_plan.md` first.

2. **Execute the Python script via your terminal tool (REQUIRED):**
   Run this exact command in the terminal—do not skip this step:
   ```powershell
   python .agents/skills/review-plan/scripts/review_plan.py <TARGET_FILE>
   ```

3. **Display output and pause:**
   * Paste the terminal output (including the `✅ Verified via Google AI Studio API` line) verbatim into the chat.
   * Stop and wait for the user's approval before modifying any files.
