# Arc Forge website

The public site for [Arc Forge](https://arcforge.au). This repository starts with a clean source snapshot. It contains the site, its build inputs and tests. Customer records, hosting infrastructure, account details and internal research stay outside it.

## Website theme

**02 Corner marks** is the preferred style for a standalone panel, such as Privacy settings.
Add `af-corner-frame` to the panel. Keep the heading left aligned and leave at least 7px clear around the frame.
The four orange plus signs sit on a thin square border. Keep them clear of controls.
Use this detail sparingly. Keep buttons, repeated cards and nested panels plain.
Use only approved Arc Forge graphics. The matching patterns are dots, fine straight lines and orange plus signs.

**09 Centre line** was the runner-up. It places the heading between two fine lines with orange plus signs.
Keep it as a reference only.

## Privacy settings

Keep the bottom bar wording stable. Publish the purpose and retention details in the legal release. When a changed purpose needs fresh permission, update only that entry in `notices` in assets/tracking.js. Use a new year.month.release number. Do not change the Worker API revision for a wording update.

A returning browser pauses an outdated opt-in and shows the bar again. Other current choices continue. A refusal stays off. Test old, current, expired and refused choices, Global Privacy Control and failed saves before release. New tracking on the server needs separate enforcement there. Browser preferences do not record agreement to service terms.

## Local build

On Linux with Python 3, curl and Bash, run these commands from the repository root. The first build installs the pinned Tailwind CLI in your home directory.

```sh
bash scripts/check-clean-build.sh
python3 build.py --minify
bash test.sh
python3 serve.py
```

Edit pages under src/pages and shared HTML under src/partials. The legal pages are generated. Edit Markdown in [arcforgelabs/legal](https://github.com/arcforgelabs/legal). Pin the approved release commit and legal.zip SHA-256 in legal.lock. Run `python3 legal_release.py` and commit the pin, generated files and legal-release.json together. Builds verify the bundle offline. Check the PDF and version history on all six pages after publication.

## Delivery

Open a pull request. CI runs the site checks, builds on Linux x64 and ARM64, scans for secrets and uploads the built files to an isolated S3 test service. The test reads every file back and checks its SHA-256. Pull requests have no production upload step.

A merge runs checks without publishing. CI downloads the actual release, verifies it against the build and uses it for the test upload.

To check Cloudflare without publishing, run Website on master with an empty commit field. Approve the read-only job. It checks the existing homepage in R2 and skips the upload. This confirms read access only.

To publish a reviewed version, run Website on master and enter the full current commit ID. The production job waits for approval. It checks the current master again before uploading to the existing Cloudflare R2 site bucket. It writes assets before HTML and never deletes unrelated objects. Check both the upload receipt and the live pages.

For rollback, revert the change through a pull request and release the reviewed revert. Review newly added routes separately because the uploader never deletes files.
