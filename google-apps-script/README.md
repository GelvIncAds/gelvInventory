# GELV INC Advertising — Google Apps Script Migration Package

This folder contains the complete Google Apps Script (`V8` runtime) migration of the **GELV INC Advertising Supply Chain & Inventory Management System**.

## Included Files
1. `appsscript.json` — Apps Script manifest (Asia/Manila timezone, V8 runtime, Web App permissions, Sheets/Drive/Mail/Userinfo OAuth scopes).
2. `Code.gs` — Server-side Google Apps Script backend powered by **Google Sheets** (auto-initialized database workbook), **Google Drive** (automatic per-user provisioning `.json` file storage), and **MailApp** (automatic HQ/branch email notifications to `jade.gelv8@gmail.com` and requestors).
3. `Index.html` — Full single-page HTML Service frontend preserving all system features:
   - Account login/signup, profile auto-forwarding, account dropdown (`Profile`, `Settings`, `Logout`)
   - Media Catalog with all 9 categories (`Tarpaulin`, `Panaflex`, `Stickers`, `Photopapers`, `Paperstocks`, `Inks`, `Films`, `Tape`, `Miscellaneous`)
   - Branch Request Portal with branch-isolated Requisition Tracker (Admins, Managers, CEO, and active Temporary Trainees see all branches)
   - Isolated Admin DB Sub-Strain (`?view=admin/<tab>`) with Employee Accounts Portal, Temporary Trainee Admin Clearance (presets, custom expiry, revocation, reset restriction), Drive JSON Archive, Inventory Manager, Requisition Fulfillment, Audit Logs, and Account Recovery Hub.

## Option A: Deploy via Google Apps Script Editor (No CLI Required)
1. Open [script.google.com](https://script.google.com) and click **New Project**.
2. Name the project **GELV INC Advertising Portal**.
3. Open **Project Settings** (gear icon) and check **Show "appsscript.json" manifest file in editor**.
4. Replace `appsscript.json` with the contents of `/google-apps-script/appsscript.json`.
5. Replace `Code.gs` with the contents of `/google-apps-script/Code.gs`.
6. Click **+** next to **Files** -> **HTML**, name it `Index`, and paste `/google-apps-script/Index.html`.
7. Run `setupGelvDatabase` once from the editor toolbar to authorize Google Sheets, Google Drive, and Mail permissions and auto-create the database spreadsheet + `GELV_Provisioned_Users` Drive folder.
8. Click **Deploy** -> **New deployment** -> Type: **Web app** -> Execute as: **Me** -> Who has access: **Anyone** (or **Anyone within your organization**) -> **Deploy**.

## Option B: Deploy via `clasp` CLI
```bash
npm install -g @google/clasp
clasp login
cd google-apps-script
clasp create --type webapp --title "GELV INC Advertising Portal"
clasp push
clasp deploy --description "Production GAS Web App"
```

## Optional Script Properties (`Project Settings -> Script Properties`)
- `GELV_SPREADSHEET_ID`: Existing Google Spreadsheet ID to bind to (auto-created if omitted).
- `GELV_PROVISIONED_FOLDER_ID`: Existing Google Drive folder ID for provisioning `.json` files (auto-created if omitted).
- `GELV_ADMIN_PASSCODE`: Admin passcode override (defaults to `GELV2026`).
