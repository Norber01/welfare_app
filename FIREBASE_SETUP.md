# Setting up the Afadzato Guan Welfare portal on Firebase (from your phone)

Everything uses Firebase's **free Spark plan**: no card, no renewals.
Your site will be at `https://YOUR-PROJECT-ID.web.app`.

You need about 20 minutes, your phone's browser (Chrome or Safari), and your Google and GitHub accounts.
Tip: if a Firebase page looks squashed, open the browser menu and tick **"Desktop site"**.

---

## Part A: Create the Firebase project

1. Go to **console.firebase.google.com** and sign in with Google.
2. Tap **Create a project** (or "Add project").
   - Name it, e.g. `staff-welfare`. Note the **project ID** shown under the name (e.g. `staff-welfare-1a2b3`). It becomes your web address.
   - Turn **Google Analytics off**, then tap **Create project**, then **Continue**.

### Turn on logins
3. In the left menu (☰): **Build → Authentication → Get started**.
4. Under **Sign-in method**, tap **Email/Password**, switch the first toggle **on** (leave "Email link" off), then **Save**.

### Create the database
5. Menu: **Build → Firestore Database → Create database**.
6. Choose a location close to you (it can't be changed later), then **Next**.
7. Choose **Start in production mode**, then **Create**.

### Add the security rules (these keep claimant names private)
8. In Firestore, open the **Rules** tab.
9. In another browser tab, open the rules file on GitHub and copy all of it:
   **github.com/Norber01/welfare_app/blob/claude/welfare-management-system-2n7gso/firestore.rules**
   Tap **Raw**, then long-press, **Select all**, **Copy**.
10. Back in Firebase, delete everything in the rules box, paste, and tap **Publish**.

### Turn on Hosting
11. Menu: **Build → Hosting → Get started**. Tap **Next**, **Next**, then **Continue to console**. You can ignore the instructions it shows.

### Get the deploy key
12. Tap the ⚙️ gear next to "Project Overview", then **Project settings**, then the **Service accounts** tab.
13. Tap **Generate new private key**, then **Generate key**. A `.json` file downloads to your phone.
    *Treat this file like a password. Don't share it or upload it anywhere else.*

---

## Part B: Connect GitHub so it publishes the site for you

14. Open your downloaded `.json` file and copy **all** of its text:
    - **iPhone:** Files app, then Downloads. Tap the file to preview it, then long-press, **Select All**, **Copy**.
    - **Android:** open it with any text-editor app (e.g. the free "QuickEdit" app), then select all and copy.
15. Go to **github.com/Norber01/welfare_app**, then **Settings** (use "Desktop site" if you can't see it), then **Secrets and variables → Actions**, then **New repository secret**.
    - Name: `FIREBASE_SERVICE_ACCOUNT`
    - Secret: paste the text, then tap **Add secret**.
16. Open the repo's **Actions** tab. If asked, tap **"I understand my workflows, go ahead and enable them"**.
17. Tap **Deploy to Firebase**, open the most recent run, and tap **Re-run all jobs**.
    Wait 1–2 minutes for the green ✓. Your site is now live.
18. Delete the downloaded `.json` file from your phone.

---

## Part C: First login (do this straight away)

19. Open **https://YOUR-PROJECT-ID.web.app**.
20. You'll see **"Let's set up your cluster welfare portal"**. Fill in:
    - the name (already filled in as **Afadzato Guan Welfare**), currency, monthly fee and money already in the fund
    - the **centers in the cluster**: one per line as `center code, center name`, for example
      `GH0101, Name of the center`. Replace the 14 sample lines with your real codes and names.
    - **your** center, your surname and other names, and a password. You become the first welfare committee member and log in with your center, surname and that password.
    The setup page appears only once. After that it is locked.
21. Then in the app:
    - **Centers:** check the codes and names. You can rename centers later. A center entered with the wrong code can be removed (while it has no staff yet) and added again.
    - **Members & roles → Add person:** choose the center and the role:
      - one **Center Accountant** for each center. They log in with their surname and the **center code** as password, and should then set their own password (top-right menu, **Set my own password**).
      - other **Welfare Committee** members. Each gets a 6-digit code to log in with. Write it down; it is shown once.
    - **Centers:** check each center's **code**. It is the password for that center's members and accountant. You can change it any time here; their logins are updated automatically.
    - **Each accountant** logs in and adds the members of their center (**My center's members → Add member**). Members log in with their surname and the **center code**, and can only view.
    - **Constitution → Edit:** replace the sample text with your real constitution.
    - **Settings → Download backup:** do this every month and keep the file safe.

**How people log in:** choose the center and type their **surname**. The password is the **center code** (e.g. GH0101) for members and accountants, or their own password if they set one. Committee members use their own code or password.
If two people at the same center share a surname, the second one gets a login name such as "Mensah Kwame", and the app suggests one.
Tip: on the phone, open the site and choose **"Add to Home screen"** so it works like an app.

---

## Later
- **New versions:** whenever app changes are pushed to GitHub, the site updates by itself in a minute or two.
- **Security rules:** when an update changes `firestore.rules`, paste the new file into Firestore → Rules → Publish (steps 11–14).
  To have GitHub publish them for you instead: open **console.cloud.google.com/iam-admin/iam**, pick the project, tap ✏️ next to the account ending in `firebase-adminsdk…`, then **Add another role** → **Firebase Rules Admin**, and again → **Service Usage Consumer** → **Save**.
- **Free limits:** about 50,000 page-data reads a day and 1 GB of storage. That is plenty for 14 centers. Photos of proofs are shrunk automatically to keep within the limits.
- **Locked out:** a committee member (or the accountant, for members of their center) taps **Reset login**. Members and accountants go back to the center code; committee members get a new code.

## If something goes wrong
- **The GitHub run shows a red ✗ "permission" error:** go to **console.cloud.google.com/iam-admin/iam**, choose your project, and find the account ending in `firebase-adminsdk-…`. Tap ✏️ Edit, then **Add another role**: add **Firebase Hosting Admin** and **API Keys Viewer**, then Save. Then re-run the job.
- **The site says "Could not reach the database":** check that step 5–7 (create database) and step 10 (Publish rules) were done.
- **"You do not have permission to do that":** the rules weren't published, or that person's role doesn't allow the action.
