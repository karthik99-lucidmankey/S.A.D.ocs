# Studio Adrah · Documents — one-time setup

About 40 minutes, on a laptop. You need the Studio Adrah Google account password once, and a GitHub account (yours is fine).
Do the steps in order. Each step says what you should see when it worked.

## 1. Sign in as Studio Adrah
1. Open Chrome, sign in to Google as **studioadrah@gmail.com** (use a separate Chrome profile so your own account isn't mixed in).

## 2. Create the Google sign-in client ID (free)
1. Go to console.cloud.google.com. Accept the terms if asked.
2. Top bar › project picker › **New project**. Name: `Studio Adrah Documents`. Create, then select it.
3. Menu › **APIs & Services › OAuth consent screen** (it may open as **Google Auth Platform**). Click **Get started**.
   - App name: `Studio Adrah Documents`; support email: studioadrah@gmail.com.
   - Audience: **External**.
   - Contact email: studioadrah@gmail.com. Agree and **Create**.
4. **Audience** (left menu) › **Test users** › **Add users**: add the three Google accounts that may sign in (Studio Adrah, Rahul's, Karthik's). Save. Leave the status as *Testing*; with only basic sign-in, no Google review is needed.
5. **Clients** (or **Credentials › Create credentials › OAuth client ID**) › Application type **Web application**, name `Documents app`.
   - Authorised JavaScript origins: `https://YOUR-GITHUB-USERNAME.github.io` (no path, no slash at the end).
   - Create. Copy the **Client ID** (ends in `.apps.googleusercontent.com`).
   ✔ You have a Client ID.

## 3. Create the server (Apps Script)
1. Go to script.google.com › **New project**. Rename it `Studio Adrah Documents – server`.
2. Delete everything in `Code.gs` and paste the whole of this package's `Code.gs`.
3. ⚙ **Project settings** › tick **Show "appsscript.json" manifest file in editor**. Back in the editor, open `appsscript.json`, replace its contents with this package's `appsscript.json`. Save (Ctrl/Cmd+S).
4. At the top of `Code.gs`, in `SETUP`:
   - `GOOGLE_CLIENT_ID`: paste the Client ID from step 2.
   - `ALLOWLIST`: the same three Google accounts, lower case.
   Save.
5. In the function menu choose **setup** › **Run**. Google asks for permission: **Review permissions** › choose studioadrah@gmail.com › **Advanced** › **Go to Studio Adrah Documents – server (unsafe)** › **Allow**. (It says unsafe only because the script is yours and not reviewed by Google.)
   ✔ The log says "Setup complete". In Google Drive you now have **Studio Adrah – Issued Documents** with `00 Register`, `E – External`, `I – Internal`.
6. **Deploy › New deployment** › gear › **Web app**:
   - Execute as: **Me (studioadrah@gmail.com)**
   - Who has access: **Anyone**
   - **Deploy**. Copy the **Web app URL** (ends in `/exec`).
   ✔ Opening that URL in a tab shows `{"ok":true,"app":"Studio Adrah Documents",...}`.

## 4. Put the app on GitHub Pages
1. github.com › **New repository** › name `adrah-docs`, **Public**, Create.
2. **Add file › Upload files** › open the `app` folder of this package, select **all files inside it** (not the folder) and drop them in › **Commit changes**.
3. Repository **Settings › Pages** › Source: **Deploy from a branch**, Branch **main**, folder **/(root)** › Save.
4. Open `config.js` in the repository › pencil (Edit):
   - `API_URL`: the Web app URL from step 3.6
   - `GOOGLE_CLIENT_ID`: the Client ID from step 2
   Commit.
   ✔ After 1–2 minutes, `https://YOUR-GITHUB-USERNAME.github.io/adrah-docs/` shows the sign-in screen.

## 5. First sign-in and settings
1. Open the app, **Sign in with Google** as studioadrah@gmail.com.
2. **Settings › Firm details**: check address and phone; fill **Udyam Reg. No.** (when you have it); **Next Project ID number** = the next number after the projects already used (e.g. 46). Save.
3. **Contacts › Team › Rahul Ch › Edit**: check designation, tick *Authorised signatory* and *Can be a reporting manager*, add the **Council of Architecture no.** Save.
4. **Settings › Username and passcode › Add user**: `rahul` and `karthik`, each with a passcode of 12+ characters. Give each passcode in person.
5. In Google Drive, share **Studio Adrah – Issued Documents** with Rahul's and Karthik's Google accounts as **Viewer** (for browsing). Don't share `00 Register`'s sheet beyond viewing.

## 6. Test, then clear the tests
1. Issue a receipt to a client named `Test Client` for ₹1. Check the PDF in Drive under `E – External › RC – Receipts › FY27 › …`.
2. Issue an offer letter to `Test Candidate`, tap **Download and sign**, and do the DigiLocker steps once with Rahul. Open the signed file in Adobe Acrobat Reader: the signature panel should show his name. Note where DigiLocker puts the visible mark, and tell Karthik if the on-screen steps' labels differ.
3. In the app, **Register** › each test document › **Cancel document** (reason: `Test`).
4. In the Apps Script editor, run **clearTestDocuments**. ✔ Log: "Cleared … test documents. Numbering starts again at 001."

## 7. Phones
On each phone open the app link › Chrome menu › **Add to Home screen** (Android) or Safari › Share › **Add to Home Screen** (iPhone).

## Changing things later
- New person who can sign in with Google: add them in the Cloud console *Test users* (step 2.4) **and** in Settings › Google accounts with access.
- Lost phone or leaked passcode: Settings › **Sign out everywhere**, then reset passcodes.
- Updating the server code: paste the new `Code.gs`, then **Deploy › Manage deployments › Edit (pencil) › Version: New version › Deploy**. The URL stays the same.
- Updating the app: upload the changed files to the repository (same names) and commit.
