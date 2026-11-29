# Domain and channel checks (Phase 6, 2026-11-15)

A site or account is treated as official only when it is shown to be official, never by its name alone (research-source-plan.md §3).

| Channel | Result | Evidence | Use |
|---|---|---|---|
| X **@ADCNig** ("African Democratic Congress") | **Official ADC channel (accepted)** | Carries ADC press statements signed by the National Publicity Secretary, Mallam Bolaji Abdullahi; its January 2026 warning about fake ADC links was posted in the same words by @BolajiADC; announcements match national media (e.g. the manifesto committee, Channels TV 2 Feb 2026) | Class B source for party documents it publishes |
| X **@BolajiADC** ("Spokesperson for the ADC") | **Official ADC spokesperson (accepted)** | Profile and statements consistent with @ADCNig and with national media attributing statements to him | Corroborates @ADCNig |
| ADC official website | **None confirmed** | No official ADC website found. In January 2026 the ADC stated that no official registration link or website was open and that circulating links were fraudulent | Any "ADC" website or PDF found online is **untrusted** until the party confirms it |
| **atiku.org** | **NOT official — do not use** | On 2026-11-15 the domain served an online slot-gambling page ("HALOJP"), with nothing about Atiku Abubakar | Never cite or link. Flag to the owner |
| X **@atiku** ("Atiku Abubakar") | **Official, verified (accepted)** | Verified flag true at retrieval; posts include ADC Presidential Campaign Council statements signed by its Director of Strategic Communication (Phrank Shaibu); content matches national media reports of the same statements | Class C source (C201–C209) |
| X **@ChibuikeAmaechi** ("Chibuike R. Amaechi") | **Official (accepted)** | Tagged by @atiku; posts match media reports (e.g. the Ubima secretariat attack) | **No policy statements found** on the priority topics |
| Joint Atiku–Amaechi campaign channel | **None found** | No joint campaign website or document reported | — |

**Capture method:** X requires a login, so official posts are read through the public read-only mirror api.fxtwitter.com, which returns the account's verification flag, the posting time and the full text (including long-form X articles). Each capture records the original x.com URL and is archived with a SHA-256 (`research/tools/capture-x.mjs`). A reviewer can open the original URL to confirm.

Media outlets (THISDAY, TheCable, Leadership, Channels, BusinessDay, Vanguard, The Guardian, Premium Times, Legit.ng, Naija News) are established Nigerian outlets and are used **only** as class E corroboration.
