# Marketing Pack

## Who it fits
Marketing owners running brand, content, events, and paid campaigns.

## Entity tables
- **Campaigns (`campaigns`)**: One row per campaign tracking owner (`people`), venue (`places`), budget, and summary outcomes, with full brief/retro in `doc`.
- **Content (`contents`)**: Articles, videos, posts, and emails linked to campaign and channel from idea through published URL.
- **Channels & Media (`channels`)**: Owned accounts, ad platforms, media, and creators linked to `orgs` (`kind: media` or `partner`) and `people`.
- Put individual sales leads in the Sales pack's `deals` table; track aggregate lead counts in `campaigns.result`.

## Common project types
- `<name>-campaign`: Single campaign (`plan.md`: goals, budget, asset checklist, owners, success metrics).
- `content-<YYYYQn>`: Quarterly editorial calendar (`plan.md`: themes, cadence, channel mix, owners).
- `<event>-booth`: Event or trade show (`plan.md`: booth logistics, collateral, staffing, post-event lead handoff).

## Cadence
- Every workday morning: Check content with `publish_date` due today or tomorrow and confirm readiness.
- Every Monday: Review editorial pipeline (chase missing drafts early) and check active campaign spend/progress.
- Month-end: Summarize channel performance and budget burn; list partner/channel renewals due next month.
- Quarterly: Campaign ROI review and drop underperforming channels in `assets/docs/`.
