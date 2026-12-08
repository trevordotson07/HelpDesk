# HelpDesk UI preview

This standalone React app is a visual prototype for HelpDesk. It uses fictional sample data and does not connect to the HelpDesk API. Changes made in the preview stay in the current browser session; the preview is not part of the production deployment.

## Start the preview

From the repository root, run:

```sh
pnpm dev:untitled
```

The preview opens at <http://127.0.0.1:5174>.

## Preview interactions

- Search, queue tabs, priority filters, date-range selection, and row selection work.
- **New ticket** opens a sample equipment-request form. Submitting adds a row for the current browser session only.
- Navigation and actions that require the HelpDesk API show a preview notice.

The preview includes adapted assets from Untitled UI Community resources. See [third-party notices](THIRD_PARTY_NOTICES.md) for attribution and licensing information. HelpDesk is an independent project and is not affiliated with or endorsed by Untitled UI.
