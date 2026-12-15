# Personal data and sharing

Open **My Data & Sharing** in the sidebar (`/my-data`) with any active login, including logins without an employee record.

- **My data** saves private notes, Drive links and uploaded files. Ownership always comes from the signed-in session. Administrators and managers have no override for this personal storage.
- **People & portals** lists active accounts by name, role, designation and department. A person's portal shows only items they shared with the viewer. Private titles, item counts, links and files are never listed for other people.
- **Share data** sends selected owned items directly to another person. They appear in **Shared with me** immediately. Recipients can read and download; only the owner can edit, delete, attach files, grant access or revoke access.
- **Request data** sends the owner a description of what is needed without exposing their private inventory. In **Requests**, the owner selects specific items and approves, or declines. Requesters can cancel pending requests. Only the two participants see request messages.
- **Share / access** on an owned item lists recipients and allows revocation. Revocation takes effect on subsequent item, attachment-list and download requests. Approval grants access to selected current items, not future items. Later changes and attachments on a shared item are visible to its recipients.

Drive links are saved as links; this feature does not connect to, import, copy, or change Google Drive permissions. Configure the external file's permissions separately. Revoking portal access cannot recall downloaded copies or revoke an external link. Files use the existing upload size and type limits.

Existing tasks, project files, HR records and operational reports retain their existing business role permissions. Store personal material in My Data. Existing attachments are not automatically copied into personal storage or shared.

The database migration runs automatically on server startup. Private item contents and attachment names are excluded from the administrator audit feed; sharing notifications contain no private content.

Validation: `npm run check` and `npm test`. `tests/personal.test.js` exercises owner isolation, administrative isolation, direct sharing, attachment/download authorization, read-only access, revocation, deletion, request approval/decline/cancellation, and invalid recipients.
