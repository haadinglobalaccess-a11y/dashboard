# Google Drive

## What works today (no setup needed)

Opsdesk uses a **Drive-link workflow**. Files stay in your Google Drive; Opsdesk stores the links and controls who sees them inside the app.

- Every **project** has a *Google Drive folder* field.
- Every **video** has *Raw footage*, *Editing file*, *Preview* and *Final* links; every **design** has *Source*, *Preview* and *Final*.
- **Employees** have a *Drive folder* link; tasks, projects, videos, designs and employee profiles accept any number of extra links (“Add link”).
- Drive preview links (`https://drive.google.com/file/d/…/view`) play inline on the video/design approval page.
- Small files (≤ 15 MB by default) can be uploaded directly; large videos should stay in Drive.

> Opsdesk controls who can **see the link** in the app. Drive itself controls who can **open the file** — share folders with the right people (or with your company domain) in Drive.

## Recommended folder structure

Create one shared folder and paste its link in **Settings → Google Drive**.

```
COMPANY WORKSPACE/
  01_Management/
  02_Employees/
  03_Clients/
  04_Active_Projects/
     <Client> — <Project>/
        Raw Files/
        Working Files/
        Internal Review/
        Submitted for Approval/
        Revisions/
        Final Approved/
  05_Video_Production/
  06_Graphic_Design/
  07_Approved_Content/
  08_Driver_Documents/
  09_Daily_Reports/
  10_Archives/
```

Suggested routine: when a project starts, create its folder with the six subfolders, paste the folder link into the project. Editors submit previews from *Submitted for Approval*; after approval, move the final into *Final Approved* and paste that link when marking the item **Delivered**.

## Full Drive API integration — not enabled in this build

Automatic folder creation, uploads into Drive and file pickers need the Google Drive API with OAuth. That is **not implemented** in this version, and the app does not pretend it is: Settings shows “Not connected”.

If you add it later, follow these rules (they are also what the codebase expects):

1. Create an OAuth 2.0 *Web application* client in Google Cloud Console; enable the Drive API.
2. Request the narrowest scope that works — `https://www.googleapis.com/auth/drive.file` (only files the app creates/opens), not full `drive`.
3. Put `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env` on the server only. Never ship them to the browser.
4. Store refresh tokens server-side (encrypted at rest), never in localStorage or cookies readable by JavaScript.
5. Keep the link workflow as a fallback for when the token expires.
