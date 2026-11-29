# Putting the welfare portal online with PythonAnywhere (from a phone)

Free hosting. Your site will be at `https://YOURNAME.pythonanywhere.com`.
Everything below can be done in your phone's browser. Turning the phone sideways (landscape) helps in the console.

## 1. Create an account
1. Go to **pythonanywhere.com**, then **Pricing & signup**, then **Create a Beginner account** (free).
2. Your username becomes your web address, so choose it carefully (e.g. `staffwelfare`).
3. Confirm your email.

## 2. Download the app (one command)
1. Open the **Consoles** tab, then under "Start a new console" tap **Bash**.
2. Paste this and press Enter:
   ```
   git clone -b claude/welfare-management-system-2n7gso https://github.com/Norber01/welfare_app.git && pip3.10 install --user -r welfare_app/requirements.txt
   ```
3. Wait until it finishes (about 1–2 minutes) and you see the `$` prompt again.

## 3. Create the website
1. Open the **Web** tab and tap **Add a new web app**, then **Next**.
2. Choose **Manual configuration** (not "Flask"), then **Python 3.10**, then **Next**.
3. On the Web tab, find **Code**, then **WSGI configuration file**, and tap the link (`/var/www/..._wsgi.py`).
4. **Delete everything** in that file and paste this, replacing `YOURNAME` with your username:
   ```python
   import sys
   path = '/home/YOURNAME/welfare_app'
   if path not in sys.path:
       sys.path.insert(0, path)

   from app import create_app
   application = create_app()
   ```
5. Tap **Save**, then go back to the **Web** tab.
6. Under **Static files**, add one entry:
   - URL: `/static/`
   - Directory: `/home/YOURNAME/welfare_app/app/static`
7. Under **Security**, turn **Force HTTPS** on.
8. Tap the big green **Reload** button at the top.

## 4. First login
Open `https://YOURNAME.pythonanywhere.com` and log in with:
- Center: **C01**, Staff ID: **ADMIN**, Password: **ChangeMe123**

You'll be asked to choose a new password. Then:
1. **Settings**: enter the association name, currency, monthly fee and the money already in the fund.
2. **Centers**: rename C01–C14 to your real centers.
3. **Staff**: add staff. Make one person per center a *Center Accountant* and the welfare executives *Welfare Officials*. Each new account shows a temporary password to pass on to that person.
4. **Constitution, then Edit**: replace the sample text with your real constitution.

## Keeping it running
- **Free accounts must be renewed every 3 months**: log in, open the **Web** tab and tap **"Run until 3 months from today"**. PythonAnywhere emails you a reminder first.
- **Back up** regularly: on the **Files** tab, download `welfare_app/instance/welfare.db` (all your records). Uploaded proofs are in `welfare_app/instance/uploads/`.
- **Getting updates** after new changes are pushed to GitHub: open a Bash console and run
  ```
  cd ~/welfare_app && git pull && pip3.10 install --user -r requirements.txt
  ```
  then tap **Reload** on the Web tab.

## Storage
The free plan has 512 MB. Photos are shrunk automatically (usually 100–300 KB each), so years of monthly proofs fit easily. PDFs are stored as uploaded.

## Troubleshooting
If the site shows "Something went wrong", open the **Web** tab and scroll to **Log files**. The **error log** shows the reason. Usually a typo in `YOURNAME` in the WSGI file is the cause.
