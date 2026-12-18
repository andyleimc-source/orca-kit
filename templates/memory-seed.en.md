# Memory

One line per fact, newest first. Longer notes go in memory/<topic>.md (everything under memory/ is loaded on every wake, so keep it short; playbooks go in playbooks/, dedup baselines in state/).
- {{DATE}} Setup: Initialized with orca-bot-kit {{VERSION}}. Owner: {{OWNER}}, workspace: {{WORK_ROOT}}, timezone: {{TZ}}, workdays: {{WORKDAY_MODE}}.
- {{DATE}} Dedup: Log alerted deadlines in state/reminded-YYYY-MM-DD.md (not memory/, which is loaded into every wake); do not repeat an alert until it enters the next window or status changes.
