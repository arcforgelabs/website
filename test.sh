#!/bin/bash

set -e

TAILWINDCSS="${HOME}/.local/bin/tailwindcss"
DIST="dist"
PASS=0
FAIL=0
WARN=0

pass() { echo "  OK    $1"; PASS=$((PASS + 1)); }
fail() { echo "  FAIL  $1"; FAIL=$((FAIL + 1)); }
warn() { echo "  WARN  $1"; WARN=$((WARN + 1)); }

echo "=== Arc Forge Smoke Tests ==="

if [ ! -d "$DIST" ]; then
    echo "Error: $DIST/ not found. Run 'python3 build.py' first."
    exit 1
fi

PAGES="404 index adelaide-hills product pricing setup contact message legal privacy terms legal/use legal/dpa legal/subprocessors legal/choices login company"
REMOVED_PAGES="welcome software business website agents-matrix variant-a variant-b variant-c websites developer field news agents openclaw/hosting openclaw/pricing work/index work/gulfview-dental work/mara-ellison-legal work/alder-quay-legal"

for page in $PAGES; do
    if [ -f "$DIST/$page.html" ]; then
        pass "$page.html built"
    else
        fail "$page.html missing"
    fi
done

for page in $REMOVED_PAGES; do
    if [ -f "$DIST/$page.html" ]; then
        fail "$page.html should not be deployed"
    else
        pass "$page.html is not deployed"
    fi
done

echo ""
echo "[Build System]"

for path in build.py src/pages src/partials src/input.css static/sitemap.xml static/llms.txt; do
    if [ -e "$path" ]; then
        pass "$path exists"
    else
        fail "$path missing"
    fi
done

if grep -R -nE '(href|src)="(//assets|assets/|https?://assets/)' src/pages src/partials >/dev/null; then
    fail "Source HTML has non-root local asset links"
else
    pass "Source HTML uses root-relative local asset links"
fi

for partial in site-head.html site-header.html site-footer.html; do
    if [ -f "src/partials/$partial" ]; then
        pass "Partial: $partial"
    else
        fail "Partial missing: $partial"
    fi
done

for page in $PAGES; do
    # Redirect stubs (for example the retired /agents page) carry no shared partials.
    if grep -q 'http-equiv="refresh"' "src/pages/$page.html"; then
        continue
    fi
    if grep -q '<!-- @include ' "src/pages/$page.html"; then
        pass "$page.html uses partials"
    else
        warn "$page.html has no partial includes"
    fi
done

echo ""
echo "[CSS]"

if [ ! -x "$TAILWINDCSS" ]; then
    fail "Tailwind CLI not found at $TAILWINDCSS"
else
    pass "Tailwind CLI found"
    TMPDIR=$(mktemp -d)
    trap 'rm -rf "$TMPDIR"' EXIT
    if "$TAILWINDCSS" -i src/input.css -o "$TMPDIR/styles.css" --minify 2>"$TMPDIR/errors.log"; then
        pass "CSS compiles"
        CSS_SIZE=$(wc -c < "$TMPDIR/styles.css")
        if [ "$CSS_SIZE" -gt 1000 ]; then
            pass "CSS output: ${CSS_SIZE} bytes"
        else
            fail "CSS output suspiciously small (${CSS_SIZE} bytes)"
        fi
        for class in hero-glow site-header tier-card package-card proof-card form-input footer-grid; do
            if grep -q "$class" "$TMPDIR/styles.css"; then
                pass ".$class in output"
            else
                fail ".$class missing from output"
            fi
        done
    else
        fail "CSS build failed"
        cat "$TMPDIR/errors.log" >&2
    fi
fi

echo ""
echo "[Site]"

# The site pages share the OpenClaw-styled head, header and footer partials.
SITE_PAGES="index adelaide-hills product pricing company contact message login 404 legal terms privacy legal/use legal/dpa legal/subprocessors legal/choices"

for partial in site-head.html site-header.html site-footer.html site-enquiry-form.html; do
    if [ -f "src/partials/$partial" ]; then
        pass "Site partial: $partial"
    else
        fail "Site partial missing: $partial"
    fi
done

for asset in bench.js oc-theme.css site.css site.js lobster-art.js af-mark-ink.svg af-mark-paper.svg; do
    if [ -f "$DIST/assets/site/$asset" ]; then
        pass "Site asset built: $asset"
    else
        fail "Site asset missing: $asset"
    fi
done

SITE_FOOTER=$(sed -n '/<footer/,/<\/footer>/p' src/partials/site-footer.html | tr -d '\n')
for page in $SITE_PAGES; do
    built_footer=$(sed -n '/<footer/,/<\/footer>/p' "$DIST/$page.html" | tr -d '\n')
    if [ "$built_footer" = "$SITE_FOOTER" ]; then
        pass "$page.html uses the site footer"
    else
        fail "$page.html footer differs from src/partials/site-footer.html"
    fi
    if grep -q 'class="oc-header oc-shell"' "$DIST/$page.html" && ! grep -q 'data-theme-toggle' "$DIST/$page.html" && ! grep -q 'href="/login"' "$DIST/$page.html"; then
        pass "$page.html has the site header, no colour-mode toggle and no /login link"
    else
        fail "$page.html has a missing site header, a colour-mode toggle or a /login link"
    fi
    for href in / /company /contact; do
        if ! grep -q "href=\"$href\"" "$DIST/$page.html"; then
            fail "$page.html header missing link to $href"
        fi
    done
    # Samuel, 23 Nov 2026: no manual toggle; colour mode always follows the device.
    if ! grep -q "oc-color-mode" "$DIST/$page.html" && grep -q "prefers-color-scheme: light" "$DIST/$page.html"; then
        pass "$page.html follows the device colour mode"
    else
        fail "$page.html missing colour-mode boot script"
    fi
done

for text in "One email." "Job sheet done." "Draft my reply" "Sign up" "Book a call"; do
    if grep -qF "$text" "$DIST/index.html"; then
        pass "Homepage contains: $text"
    else
        fail "Homepage missing: $text"
    fi
done

# Customer sign-in (23 Nov 2026): a person who finds the site can sign in without knowing the console address.
CONSOLE="https://platform.arcforge.au/"
if grep -q "^/login $CONSOLE 302$" static/_redirects \
    && grep -q "^/signin $CONSOLE 302$" static/_redirects \
    && grep -q "^/sign-in $CONSOLE 302$" static/_redirects \
    && grep -q 'def _redirect_login(self):' serve.py \
    && grep -q "self.send_header(\"Location\", \"$CONSOLE\")" serve.py \
    && grep -q "http-equiv=\"refresh\" content=\"0; url=$CONSOLE\"" "$DIST/login.html" \
    && ! grep -RniE 'deck\.arcforge\.au|href="/login"' "$DIST" --include='*.html'; then
    pass "/login, /signin and /sign-in go to console sign-in"
else
    fail "/login, /signin and /sign-in should go to console sign-in"
fi

for page in $SITE_PAGES; do
    if grep -qF "oc-header-signin\" href=\"$CONSOLE\">Log in</a>" "$DIST/$page.html" \
        && grep -qF "<a href=\"$CONSOLE\">Log in</a>" "$DIST/$page.html"; then
        pass "$page.html has Log in in the header and footer"
    else
        fail "$page.html should have Log in in the header and footer"
    fi
done

for page in index adelaide-hills; do
    url=https://arcforge.au/
    title="AI assistants for small businesses in Adelaide | Arc Forge"
    if [ "$page" = adelaide-hills ]; then
        url=https://arcforge.au/adelaide-hills
        title="AI for Adelaide Hills trades | Preparing a fencing quote | Arc Forge"
    fi
    if grep -Fq "rel=\"canonical\" href=\"$url\"" "$DIST/$page.html" && grep -Fq "<title>$title</title>" "$DIST/$page.html" && grep -Fq "<loc>$url</loc>" "$DIST/sitemap.xml"; then
        pass "$page search title, canonical URL and sitemap"
    else
        fail "$page has inconsistent search metadata"
    fi
    if grep -Fq 'class="try"' "$DIST/$page.html" && grep -Fq '/assets/site/bench.js' "$DIST/$page.html" && grep -Fq '<dialog id="booking"' "$DIST/$page.html" && grep -Fq 'mailto:hello@arcforge.au?subject=Call' "$DIST/$page.html"; then
        pass "$page includes job demo, calendar and callback"
    else
        fail "$page missing job demo or booking fallback"
    fi
    main_copy=$(sed -n '/<main id="main">/,/<\/main>/p' "$DIST/$page.html")
    if printf '%s' "$main_copy" | grep -F 'class="oc-button"' | grep -Fq 'id="call" href="https://cal.com/arcforge/free-call"' && [ "$(printf '%s' "$main_copy" | grep -o 'class="oc-button' | wc -l)" -eq 1 ] && ! printf '%s' "$main_copy" | grep -qE 'A\$[0-9]|/pricing'; then
        pass "$page has one main booking action and no prices"
    else
        fail "$page should lead to the Arc Forge free call"
    fi
done
if grep -Fq "calLink:'arcforge/free-call'" "$DIST/assets/site/bench.js" && grep -Fq 'href="/adelaide-hills"' "$DIST/index.html" && grep -Fq 'href="/"' "$DIST/adelaide-hills.html"; then
    pass "Related local pages and embedded booking route"
else
    fail "Local landing page links or calendar route missing"
fi

# Self-serve offer (16 Nov 2026): home and pricing send buyers to the console; prices stay labelled as drafts until the lock.
if grep -q 'href="/message?topic=sales&amp;offer=openclaw"' "$DIST/index.html"; then
    pass "Homepage Let's talk routes to the sales enquiry form"
else
    fail "Homepage Let's talk should route to /message?topic=sales&offer=openclaw"
fi
# Samuel, 23 Nov 2026: three cards. Team (A$497 with GST) is the middle card; Enterprise shows no price and books a call.
if grep -q 'href="/message?topic=sales&amp;offer=team"' "$DIST/pricing.html" \
    && grep -q 'name="product" value="enterprise"' "$DIST/pricing.html" \
    && [ "$(grep -c 'class="oc-plan-name">' "$DIST/pricing.html")" = 3 ] \
    && grep -q 'class="oc-plan-amount">A\$497<' "$DIST/pricing.html" \
    && grep -q 'class="oc-plan-amount">A\$69<' "$DIST/pricing.html" \
    && grep -q 'class="oc-plan-amount">Custom<' "$DIST/pricing.html" \
    && grep -q 'class="oc-plan-name">Pro<' "$DIST/pricing.html"; then
    pass "Pricing has three cards: Pro A\$69, Team A\$497, Enterprise Custom with Notify me"
else
    fail "pricing.html should have three cards: Pro A\$69, Team A\$497 and Enterprise Custom with Notify me"
fi
# Notify me (platform#1385): each plan not on sale has the form, with the server's exact consent wording and no ticked box.
if grep -q 'name="product" value="starter"' "$DIST/pricing.html" \
    && grep -qF 'Email me once when this is on sale. I can unsubscribe at any time.' "$DIST/pricing.html" \
    && grep -qF 'Also email me Arc Forge news and offers, at most once a month.' "$DIST/pricing.html" \
    && grep -q "fetch('/notify'" "$DIST/pricing.html" \
    && ! grep -qE 'type="checkbox"[^>]*checked' "$DIST/pricing.html" \
    && grep -q '>Join now<' "$DIST/pricing.html" \
    && grep -q 'id="emails"' "$DIST/privacy.html"; then
    pass "Plans not on sale have Notify me with the consent wording, and privacy explains the emails"
else
    fail "pricing.html needs Notify me on plans not on sale, with the exact consent wording and unticked boxes, Join now on Team, and privacy.html#emails"
fi
priced=$(grep -c 'class="oc-plan-amount">A\$' "$DIST/pricing.html")
# Samuel, 23 Nov 2026: card notes do not repeat "with GST"; the price shown is already the total.
gst=$(grep -c 'class="oc-plan-note"><span data-price-note' "$DIST/pricing.html")
drafts=$(grep -cE 'class="oc-plan-name">[^<]+</h[23]><span class="oc-draft">(Draft price|Coming soon|Not available yet)<' "$DIST/pricing.html")
notify=$(grep -c 'class="oc-notify" data-notify' "$DIST/pricing.html")
plans=$(grep -c 'class="oc-plan-name">' "$DIST/pricing.html")
if [ "$priced" -gt 0 ] && [ "$priced" = "$gst" ] && [ "$drafts" = "$notify" ] && [ "$drafts" -lt "$plans" ] \
    && ! grep -qE 'A\$[0-9,]+ of AI|AI use stops at A\$|a (month|year) with GST' "$DIST/pricing.html"; then
    pass "Each price has a billing note without a GST remark; every plan not on sale is Draft with Notify me; AI shows as an allowance"
else
    fail "pricing.html: $priced prices, $gst GST totals, $drafts Draft labels, $notify Notify me forms; AI must show as an allowance, not dollars"
fi
# Samuel, 23 Nov 2026: Monthly / Annual toggle, annual = 2 months free.
if grep -q 'data-billing-option="annual"' "$DIST/pricing.html" \
    && grep -q 'data-annual="A\$414.17"' "$DIST/pricing.html" \
    && grep -q 'A\$4,970 a year, paid once' "$DIST/pricing.html"; then
    pass "Pricing has the Monthly / Annual toggle with 2 months free"
else
    fail "pricing.html needs the Monthly / Annual toggle with Team at A\$4,970 a year"
fi
# Samuel, 16 Nov 2026: customer copy never says "coding".
if grep -qi 'coding' "$DIST/pricing.html" "$DIST/index.html"; then
    fail "Pricing and home copy should not say coding"
else
    pass "Pricing and home copy do not say coding"
fi
for page in $SITE_PAGES; do
    if grep -qE 'data-plan-id=|data-checkout-plan=|agent-offer-contract|/assets/site/pricing\.js|/api/checkout|agent-comparison' "$DIST/$page.html"; then
        fail "$page.html still carries the retired plan cards, checkout or offer contract"
    fi
    if grep -qE 'A\$(67|97|307|507|247)\b|\b(Go|Plus|Ultra) plan|Go, Plus|Setup / Rescue' "$DIST/$page.html"; then
        fail "$page.html still shows retired plan tiers or prices"
    fi
done
pass "Live pages carry no retired plan tiers, prices or checkout"

if [ -f "$DIST/assets/site/pricing.js" ] || [ -f src/partials/site-plans.html ]; then
    fail "Retired plan checkout script or partial still built"
else
    pass "Retired plan checkout script and partial removed"
fi

for retired in /agents /openclaw/hosting /openclaw/pricing /openclaw-hosting /openclaw-pricing; do
    if grep -q "^$retired / 301$" static/_redirects; then
        pass "Retired $retired 301-redirects to the homepage"
    else
        fail "Retired $retired should 301-redirect to the homepage"
    fi
    if grep -rq "href=\"$retired\"" src/pages src/partials/site-*.html; then
        fail "Live pages still link to retired $retired"
    fi
done

# Dictate is off the main site (2026-11-16): no nav links, the download pages redirect home.
# Samuel, 16 Nov 2026: nothing Dictate or Windows-related stays live.
if grep -rliE 'dictate|windows|microsoft store' "$DIST" --include='*.html' --include='*.txt' --include='*.xml' | grep -q .; then
    fail "Built site still names Dictate, Windows or the Microsoft Store"
else
    pass "Built site does not name Dictate, Windows or the Microsoft Store"
fi
for retired in /download /download/dictate; do
    if grep -q "^$retired / 301$" static/_redirects; then
        pass "Retired $retired 301-redirects to the homepage"
    else
        fail "Retired $retired should 301-redirect to the homepage"
    fi
    if [ -f "$DIST$retired.html" ] || [ -f "$DIST$retired/index.html" ]; then
        fail "Retired $retired page is still built"
    fi
done

# Customer copy sells the result, not the tool: no third-party agent product name on the main pages.
# Code values stay (the form intake reads offer=openclaw); comments are not copy.
if grep -i 'openclaw' src/partials/site-header.html src/partials/site-footer.html "$DIST/index.html" "$DIST/pricing.html" \
    "$DIST/company.html" "$DIST/contact.html" "$DIST/message.html" | grep -vE 'offer=openclaw|value="openclaw"|topicByParam|<!--' | grep -q .; then
    fail "Main pages should not name the agent product"
else
    pass "Main pages do not name the agent product"
fi

for hidden_href in /software /welcome /agents-matrix /variant-a /variant-b /variant-c /news; do
    if grep -q "href=\"$hidden_href\"" "$DIST/index.html"; then
        fail "Homepage still links to hidden page $hidden_href"
    else
        pass "Homepage hides $hidden_href"
    fi
done

if grep -qE '^(html|body|html, body)[^{]*\{[^}]*overflow-x:[[:space:]]*hidden' src/input.css assets/site/site.css; then
    fail "Mobile overflow must be fixed at component level, not hidden globally"
else
    pass "No global page-level horizontal overflow masking"
fi

if grep -R -nE '/assets/[^"'"'"' ]*-v7|arc-forge-v7-icon-512' src/pages src/partials "$DIST"/*.html >/dev/null; then
    fail "Active pages still reference archived v7 logo assets"
else
    pass "Active pages use current logo assets, not archived v7 logo"
fi

if grep -q 'href="/favicon.ico"' "$DIST/index.html" \
    && grep -q 'href="/assets/icons/favicon.svg"' "$DIST/index.html" \
    && grep -q 'href="/assets/icons/apple-touch-icon.png"' "$DIST/index.html" \
    && grep -q '/assets/icons/favicon.svg' "$DIST/assets/site.webmanifest" \
    && ! grep -q 'arc-forge-website-logo-pack' "$DIST/index.html" "$DIST/assets/site.webmanifest"; then
    pass "Website uses the flat /assets/icons/ favicon set (brand logo-pack not deployed)"
else
    fail "Website favicon assets do not match current standard"
fi

if [ -f "$DIST/assets/tracking.js" ]; then
    pass "Tracking asset present"
else
    fail "Tracking asset missing"
fi

if grep -q '/assets/tracking.js' "$DIST/index.html" && grep -q 'data-meta-pixel-id' "$DIST/index.html"; then
    pass "Homepage loads tracking script"
else
    fail "Homepage missing tracking script"
fi

if grep -q 'Meta Pixel loads only when data-meta-pixel-id is configured' "$DIST/index.html"; then
    pass "Tracking script documents inactive Meta Pixel default"
else
    fail "Tracking script comment should state Meta Pixel is inactive until configured"
fi

if grep -q 'if (hasMetaPixel)' "$DIST/assets/tracking.js" && grep -q 'arcForgeTrackingReady = hasMetaPixel' "$DIST/assets/tracking.js"; then
    pass "Meta Pixel loads only after ID validation"
else
    fail "Meta Pixel should load only after ID validation"
fi

for event_name in AgentSetupQuoteClick MessageFormSubmit; do
    if grep -q "$event_name" "$DIST/assets/tracking.js"; then
        pass "Tracking event wired: $event_name"
    else
        fail "Tracking event missing: $event_name"
    fi
done

if grep -q 'trackStandard("Lead"' "$DIST/assets/tracking.js"; then
    pass "Meta standard Lead event wired"
else
    fail "Meta standard Lead event should be wired"
fi

if grep -qE 'AgentCheckoutStart|AgentPlansView|AgentPricingVariantViewed|HomepageTryAgentsClick|InitiateCheckout|data-checkout-plan|/api/checkout|offer_variant|featured_plan_id' "$DIST/assets/tracking.js"; then
    fail "Tracking still carries retired plan checkout or offer-variant events"
else
    pass "Tracking carries no retired plan checkout or offer-variant events"
fi

if grep -Fq 'a[href^="/message"]' "$DIST/assets/tracking.js" && grep -Fq "document.querySelectorAll('form')" "$DIST/assets/tracking.js"; then
    pass "Tracking preserves attribution into message links and forms"
else
    fail "Tracking should preserve attribution into message links and forms"
fi

if grep -q 'AgentTrialIntent\|prompt_length\|prompt_value\|prompt_text\|prompt:' "$DIST/assets/tracking.js"; then
    fail "Tracking should not include temporary Agents trial prompt handling"
else
    pass "Tracking omits temporary Agents trial prompt handling"
fi

echo ""
echo "[Retired Routes]"

if grep -rhoE 'href="/[^"#?]*-[^"#?]*"' src/pages src/partials/site-*.html | grep -v '/assets/' | grep -vxF 'href="/adelaide-hills"' | grep -q .; then
    fail "Unexpected hyphenated route outside /adelaide-hills"
else
    pass "Only the Hills landing page uses a hyphenated route"
fi

for old in /third-party-notices /acceptable-use /openclaw; do
    if grep -q "^$old /[^ ]* 301$" static/_redirects; then
        pass "Old slug $old 301-redirects"
    else
        fail "Old slug $old should 301-redirect"
    fi
done


if grep -q "Tell us the job you hate" "$DIST/index.html"; then
    fail "Homepage still carries the retired free-trial offer"
else
    pass "Homepage no longer carries the free-trial offer"
fi

# The legal concept was renamed Alder Quay Legal -> Mara Ellison Legal on 2026-07-15.
# The old URL was indexed, so the stub must keep redirecting rather than 404.
if grep -q '<loc>https://arcforge.au/work/alder-quay-legal</loc>' "$DIST/sitemap.xml"; then
    fail "Sitemap should not list the retired alder-quay-legal URL"
else
    pass "Sitemap lists only the renamed mara-ellison-legal URL"
fi

if grep -q '"@type": "Service"' "$DIST/index.html" && grep -q '"name": "Managed AI agents"' "$DIST/index.html" && ! grep -qE '"@type": "(Offer|AggregateOffer)"|"price"' "$DIST/index.html"; then
    pass "Homepage structured data describes managed AI agents without draft prices"
else
    fail "Homepage structured data should describe managed AI agents without draft prices"
fi

for page in login; do
    if grep -q 'name="robots" content="noindex, follow"' "$DIST/$page.html"; then
        pass "$page.html is hidden from indexing"
    else
        fail "$page.html should be noindex"
    fi
done

if [ -f "$DIST/enterprise.html" ]; then
    fail "Enterprise page should not be built"
else
    pass "Enterprise page is not built"
fi

echo ""
echo "[Public Content Pages]"


for path in news/private-ai-agent-hosting news/in-person-enterprise-integration news/one-operating-stack status enterprise; do
    if [ -f "$DIST/$path.html" ]; then
        fail "$path.html should not be built"
    else
        pass "$path.html is not built"
    fi
done


if [ -f "$DIST/company.html" ] && grep -q 'The practical tech company.</h1>' "$DIST/company.html" && grep -q 'id="principles"' "$DIST/company.html" && grep -q 'assets/company-page.js' "$DIST/company.html"; then
    pass "company.html built with contact-style layout and portrait loader"
else
    fail "company.html missing or incomplete"
fi

for pair in "/privacy/dictate /privacy" "/legal/notices /legal" "/third-party-notices /legal"; do
    set -- $pair
    if grep -q "^$1 $2 301$" static/_redirects \
        && [ ! -f "$DIST$1.html" ]; then
        pass "Retired $1 301-redirects to $2"
    else
        fail "Retired $1 should 301-redirect to $2 and not be built"
    fi
done

if grep -q 'The practical tech company' "$DIST/company.html" \
    && grep -q 'make powerful tech actually usable' "$DIST/company.html"; then
    pass "company.html metadata matches canonical company wording"
else
    fail "company.html metadata missing canonical company tagline or lead"
fi

if grep -q 'The practical tech company' "$DIST/llms.txt" \
    && grep -q 'Arc Forge is built to make powerful tech actually usable' "$DIST/llms.txt"; then
    pass "llms.txt includes canonical company wording"
else
    fail "llms.txt missing canonical company wording"
fi


if grep -q 'href="/company"' "$DIST/index.html" "$DIST/legal.html" "$DIST/contact.html"; then
    pass "Visible pages include footer link to /company"
else
    fail "Visible pages missing footer link to /company"
fi

for retired in /websites /developer /work /field /news; do
    if grep -q "^$retired / 301$" static/_redirects; then
        pass "Retired $retired redirects to the homepage"
    else
        fail "Retired $retired should redirect to the homepage"
    fi
    if grep -rq "href=\"$retired\"" src/pages src/partials/site-*.html; then
        fail "Live pages still link to retired $retired"
    else
        pass "Live pages no longer link to retired $retired"
    fi
done

echo ""
echo "[Offer Landing /setup]"

SETUP="$DIST/setup.html"
for text in "You've decided on AI. We show you where to start" "to your AI employee." "They draft, you approve." "Book my diagnostic call" "We take on three setups at a time." "While you were on site" "Nothing is sent or paid until you approve it." "Will AI wreck my business?" "Is it secure? Will I still get insured?" "We don't have time to learn another tool." "Arc Forge is not affiliated with it"; do
    if grep -qF "$text" "$SETUP"; then
        pass "/setup contains: $text"
    else
        fail "/setup missing: $text"
    fi
done
if grep -q 'action="/enquiry"' "$SETUP" && grep -q "fetch('/enquiry'" "$SETUP" && grep -q 'name="offer" value="ai-office-setup"' "$SETUP"; then
    pass "/setup form posts to /enquiry tagged offer=ai-office-setup"
else
    fail "/setup form should post to /enquiry tagged offer=ai-office-setup"
fi
if grep -q 'name="website"' "$SETUP" && grep -q 'name="_timestamp"' "$SETUP"; then
    pass "/setup anti-spam fields present"
else
    fail "/setup anti-spam fields missing"
fi
for field in phone business staff budget; do
    if grep -q "\"$field\":" form_intake.py; then
        pass "/enquiry keeps the /setup $field field"
    else
        fail "/enquiry drops the /setup $field field"
    fi
done
if grep -q '<meta name="robots" content="noindex">' "$SETUP" && ! grep -q '<loc>https://arcforge.au/setup</loc>' "$DIST/sitemap.xml"; then
    pass "/setup is noindex and out of the sitemap (sent by link)"
else
    fail "/setup should be noindex and out of the sitemap"
fi
if grep -q 'class="oc-nav' "$SETUP"; then
    fail "/setup should not carry the site nav"
else
    pass "/setup has no site nav (one action)"
fi
if grep -q 'href="/privacy"' "$SETUP" && grep -q 'href="/terms"' "$SETUP"; then
    pass "/setup footer links privacy and terms"
else
    fail "/setup footer should link privacy and terms"
fi
# Headline (issue #58): one real job with a fixed end. Payroll is the lead and the no-JavaScript text.
if grep -qF 'Hand your <span class="oc-job" data-job-rotator><span data-job="payroll">payroll mess</span>' "$SETUP"; then
    pass "/setup headline leads with the payroll job, visible without JavaScript"
else
    fail "/setup headline should lead with the payroll job, visible without JavaScript"
fi
for job in 'data-job="bills" hidden>pile of Xero bills<' 'data-job="quotes" hidden>quote chasing<'; do
    if grep -qF "$job" "$SETUP"; then
        pass "/setup headline carries the hidden job: $job"
    else
        fail "/setup headline missing the hidden job: $job"
    fi
done
if grep -qF "get('job')" "$SETUP" && grep -qF "(prefers-reduced-motion: reduce)" "$SETUP"; then
    pass "/setup headline takes ?job= and does not rotate under reduced motion"
else
    fail "/setup headline should take ?job= and respect reduced motion"
fi
if grep 'AI employee' "$SETUP" | grep -qvE '<h1|og:title|twitter:title'; then
    fail "/setup should use \"AI employee\" in the headline only"
else
    pass "/setup uses \"AI employee\" in the headline only"
fi
# Price is not confirmed (arcforgelabs/business#61): budget ranges only, no offer price.
if grep -qiE 'A\$6,?000|\$6k' "$SETUP"; then
    fail "/setup shows an unconfirmed price"
else
    pass "/setup shows no offer price"
fi

echo ""
echo "[Contact Forms]"

for page in message; do
    if grep -q 'action="/enquiry"' "$DIST/$page.html" && grep -q 'data-enquiry-form' "$DIST/$page.html" && grep -q "fetch('/enquiry'" "$DIST/$page.html"; then
        pass "$page form posts to /enquiry"
    else
        fail "$page form should post to /enquiry"
    fi
    if grep -q 'n8n.hub.arcforge.au' "$DIST/$page.html"; then
        fail "$page still references the dead n8n webhook"
    else
        pass "$page has no n8n webhook"
    fi
    if grep -q 'name="website"' "$DIST/$page.html" && grep -q 'name="_timestamp"' "$DIST/$page.html"; then
        pass "$page anti-spam fields present"
    else
        fail "$page anti-spam fields missing"
    fi
    if grep -q 'name="offer"' "$DIST/$page.html" && grep -q 'name="package"' "$DIST/$page.html" && grep -q 'name="source_path"' "$DIST/$page.html" && grep -q 'name="subject"' "$DIST/$page.html" && grep -q 'name="topic"' "$DIST/$page.html"; then
        pass "$page offer routing fields present"
    else
        fail "$page offer routing fields missing"
    fi
    if grep -q 'id="form-success"' "$DIST/$page.html" && grep -q 'id="form-error"' "$DIST/$page.html" && grep -q 'mailto:hello@arcforge.au' "$DIST/$page.html"; then
        pass "$page success, error, and mailto fallback present"
    else
        fail "$page success, error, or mailto fallback missing"
    fi
done

echo ""
echo "[SEO Files]"

if grep -q "https://arcforge.au/" "$DIST/sitemap.xml"; then
    pass "Sitemap contains https://arcforge.au/"
else
    fail "Sitemap missing https://arcforge.au/"
fi

for loc in "https://arcforge.au/company" "https://arcforge.au/contact" "https://arcforge.au/message" "https://arcforge.au/legal"; do
    if grep -q "$loc" "$DIST/sitemap.xml"; then
        pass "Sitemap contains $loc"
    else
        fail "Sitemap missing $loc"
    fi
done

if grep -q "<loc>https://arcforge.au/openclaw/pricing</loc>" "$DIST/sitemap.xml" || grep -q "<loc>https://arcforge.au/openclaw/hosting</loc>" "$DIST/sitemap.xml"; then
    fail "Sitemap still lists the retired OpenClaw hosting or pricing page"
else
    pass "Sitemap omits the retired OpenClaw hosting and pricing pages"
fi

if grep -q "<loc>https://arcforge.au/agents</loc>" "$DIST/sitemap.xml"; then
    fail "Sitemap still lists the retired /agents page"
else
    pass "Sitemap omits the retired /agents redirect"
fi

for loc in websites developer work field news; do
    if grep -Fq "<loc>https://arcforge.au/$loc</loc>" "$DIST/sitemap.xml"; then
        fail "Sitemap still lists retired /$loc"
    else
        pass "Sitemap omits retired /$loc"
    fi
done

for loc in "https://arcforge.au/website" "https://arcforge.au/business" "https://arcforge.au/software" "https://arcforge.au/status" "https://arcforge.au/enterprise" "https://arcforge.au/login" "https://arcforge.au/welcome" "https://arcforge.au/news/private-ai-agent-hosting" "https://arcforge.au/news/in-person-enterprise-integration" "https://arcforge.au/news/one-operating-stack"; do
    # Match the exact <loc> element: a bare substring check would let /website match live /websites.
    if grep -Fq "<loc>$loc</loc>" "$DIST/sitemap.xml"; then
        fail "Sitemap still contains hidden page $loc"
    else
        pass "Sitemap hides $loc"
    fi
done

if grep -Fq "AI assistants for Australian businesses" "$DIST/llms.txt" && grep -Fq "https://arcforge.au/adelaide-hills" "$DIST/llms.txt" && ! grep -qE "https://arcforge.au/(developer|openclaw/pricing|openclaw/hosting)|A\\\$67|\{\{" "$DIST/llms.txt"; then
    pass "llms.txt describes the one offer and live pages"
else
    fail "llms.txt missing current positioning or page list"
fi


if grep -q "arcforge.au/download" "$DIST/llms.txt" || grep -q "Dictate install" "$DIST/llms.txt"; then
    fail "llms.txt should not route to the retired Dictate download pages"
else
    pass "llms.txt omits the retired Dictate download pages"
fi

# \b keeps retired singular /website distinct from the live /websites page.
if grep -q "Retired URLs" "$DIST/llms.txt" && grep -Eq "/website\b" "$DIST/llms.txt" && ! grep -Eq "https://arcforge\.au/website\b" "$DIST/llms.txt"; then
    pass "llms.txt documents retired routes without linking them"
else
    fail "llms.txt should document retired routes without live /website links"
fi

if grep -q "https://arcforge.au/business" "$DIST/llms.txt"; then
    fail "llms.txt still advertises archived /business page"
else
    pass "llms.txt hides archived /business page"
fi


if grep -Eq "https://arcforge\.au/website\b" "$DIST/llms.txt"; then
    fail "llms.txt still advertises archived /website page"
else
    pass "llms.txt hides archived /website page"
fi


if grep -q "Custom software development" "$DIST/llms.txt" || grep -q "https://arcforge.au/software" "$DIST/llms.txt"; then
    fail "llms.txt still advertises hidden software offer"
else
    pass "llms.txt hides software offer"
fi

if grep -q "https://arcforge.au/company" "$DIST/sitemap.xml"; then
    pass "Sitemap contains https://arcforge.au/company"
else
    fail "Sitemap missing https://arcforge.au/company"
fi

if grep -q "https://arcforge.au/company" "$DIST/llms.txt"; then
    pass "llms.txt contains https://arcforge.au/company"
else
    fail "llms.txt missing https://arcforge.au/company"
fi

if grep -q "Disallow: /website" "$DIST/robots.txt" && grep -q "Disallow: /business" "$DIST/robots.txt"; then
    pass "robots.txt blocks retired marketing routes"
else
    fail "robots.txt should disallow retired /website and /business paths"
fi

echo ""
if grep -q 'demo.arcforge.au' "$DIST/sitemap.xml"; then
    fail "Sitemap must not contain non-indexed demo URLs"
else
    pass "Sitemap excludes non-indexed demo URLs"
fi

echo ""
echo "[Cleanup]"

CSS_HASH=$(md5sum "$DIST/assets/styles.css" | cut -c1-8)
WEBGL_HERO_HASH=""
TRACKING_HASH=""
if [ -f "$DIST/assets/webgl-hero.js" ]; then
    WEBGL_HERO_HASH=$(md5sum "$DIST/assets/webgl-hero.js" | cut -c1-8)
fi
if [ -f "$DIST/assets/tracking.js" ]; then
    TRACKING_HASH=$(md5sum "$DIST/assets/tracking.js" | cut -c1-8)
fi

while IFS= read -r html_file; do
    page="${html_file#$DIST/}"
    if grep -q 'cdn.tailwindcss.com' "$html_file"; then
        fail "$page has Tailwind CDN"
    fi
    if grep -qE '(href|src)="//assets/' "$html_file"; then
        fail "$page has protocol-relative local asset link"
    fi
    if grep -qE '(href|src)="assets/' "$html_file"; then
        fail "$page has relative local asset link"
    fi
    if grep -qE '(href|src)="https?://assets/' "$html_file"; then
        fail "$page points local asset at assets host"
    fi
    if grep -q 'assets/styles.css' "$html_file"; then
        if grep -qP "href=\"/assets/styles\\.css\\?v=${CSS_HASH}\"" "$html_file"; then
            pass "$page CSS hash matches built stylesheet"
        else
            fail "$page missing stylesheet with current hash"
        fi
    elif grep -q 'assets/site/site.css' "$html_file"; then
        for site_asset in oc-theme.css site.css site.js lobster-art.js bench.js; do
            if grep -q "assets/site/$site_asset" "$html_file"; then
                site_hash=$(md5sum "$DIST/assets/site/$site_asset" | cut -c1-8)
                if grep -q "/assets/site/$site_asset?v=$site_hash\"" "$html_file"; then
                    pass "$page $site_asset hash matches built asset"
                else
                    fail "$page $site_asset link missing current hash"
                fi
            fi
        done
    elif grep -q 'http-equiv="refresh"' "$html_file" && grep -q 'noindex' "$html_file"; then
        pass "$page is a noindex redirect stub"
    else
        fail "$page has no stylesheet"
    fi
    if grep -q 'webgl-hero.js' "$html_file"; then
        if [ -n "$WEBGL_HERO_HASH" ] && grep -qP "src=\"/assets/webgl-hero\\.js\\?v=${WEBGL_HERO_HASH}\"" "$html_file"; then
            pass "$page WebGL hero hash matches built script"
        else
            fail "$page WebGL hero link missing current hash"
        fi
    fi
    if grep -q 'tracking.js' "$html_file"; then
        if [ -n "$TRACKING_HASH" ] && grep -qP "src=\"/assets/tracking\\.js\\?v=${TRACKING_HASH}\"" "$html_file"; then
            pass "$page tracking hash matches built script"
        else
            fail "$page tracking link missing current hash"
        fi
    fi
done < <(find "$DIST" -name '*.html' | sort)

pass "No Tailwind CDN references"

echo ""
echo "=== Results: ${PASS} passed, ${FAIL} failed, ${WARN} warnings ==="

if [ "$FAIL" -gt 0 ]; then
    echo "FAIL — fix ${FAIL} issue(s) before deploying."
    exit 1
fi

if [ "$WARN" -gt 0 ]; then
    echo "WARN — review ${WARN} warning(s) before deploying."
    exit 0
fi

echo "PASS"
