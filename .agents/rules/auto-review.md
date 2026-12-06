---
trigger: always_on
---
When the user types `/review-plan` (with or without a file path):
1. Do NOT review the plan yourself.
2. Immediately call `run_command` to execute:
   `python .agents/skills/review-plan/scripts/review_plan.py <file_path_or_.antigravity/current_plan.md>`
3. Print the exact terminal output and pause.
