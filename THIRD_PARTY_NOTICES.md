# Third-party notices

HelpDesk application code is licensed under the GNU Affero General Public License version 3 only; see [LICENSE](LICENSE). Third-party assets and libraries retain their own terms.

## Production web app

The web bundle includes Inter Variable, Lucide React, React, React DOM, and Scheduler. The web build copies the installed package versions and complete license texts to `apps/web/dist/THIRD_PARTY_NOTICES.md` and `apps/web/dist/licenses/`. The running web app serves these at `/THIRD_PARTY_NOTICES.md` and `/licenses/`.

## Setup wizard

The Go setup wizard embeds Inter Variable. Its full SIL Open Font License text is included at [apps/setup/web/INTER-LICENSE.txt](apps/setup/web/INTER-LICENSE.txt) and is available from the local setup page at `/assets/INTER-LICENSE.txt`.

## Untitled UI Community icons

The production web app bundles a small, curated subset of icons from Untitled UI's free Community resources in [apps/web/src/assets/untitled-ui-icons](apps/web/src/assets/untitled-ui-icons).

Attribution: Untitled UI, [free Figma UI kit and design system](https://www.untitledui.com/free-figma-ui-kit) and [free icon library](https://www.untitledui.com/resources/icons). The icon strokes were adapted to inherit the app theme through `currentColor`.

Figma's Community licensing terms state that free files use CC BY 4.0 by default unless the creator specifies different terms. Review the terms for the specific source files before redistributing adapted assets. See [Figma Community copyright and licensing](https://help.figma.com/hc/en-us/articles/360042296374-Figma-Community-copyright-and-licensing). These icons retain their own terms and are not relicensed under AGPL.

The standalone preview-only placeholder mark and sample portraits are not bundled in the production app. See [apps/untitled-ui-preview/THIRD_PARTY_NOTICES.md](apps/untitled-ui-preview/THIRD_PARTY_NOTICES.md) for their asset details.
