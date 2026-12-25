# Cosmo Hacks 2026 — AirBridge VN eligibility audit

Checked locally on 2026-12-25 (Asia/Ho_Chi_Minh). This is a preparation draft, not a submission.

## Event facts used

- Theme: Tech for Student & Community Life.
- Division: Middle/High School.
- Build window: 2026-12-19 10:00 CST through 2027-01-18 16:00 CST.
- Submission deadline: 2027-01-19 05:00 Asia/Ho_Chi_Minh.
- Required: public GitHub repository, Devpost description, 2–3 minute demo video stating the division at the start.
- Reusing a substantially identical project from an earlier hackathon is ineligible; prior work must be disclosed.

## AirBridge VN timeline evidence

- First commit in this repository: `e9536e0`, author date `2026-12-21T16:02:20Z` (23:02 Asia/Ho_Chi_Minh), after the Cosmo build window opened.
- Current local HEAD at audit time: `ebb94a1`, author date `2026-12-24T22:32:45Z`.
- Commit count at audit time: 99.
- v1.5.0 was publicly released during the build window. Public release during the window is disclosed here; AirBridge VN was not presented in this audit as a reused entry from an earlier hackathon.

## Honest positioning

AirBridge VN is the classroom/community use of AirBridge VN: a teacher or class organizer opens a temporary Guest QR on a Windows PC; students scan it with a phone camera and send assignment files, class photos/videos, or group documents without installing an app or creating an account. Guests can only upload into an approval queue; they cannot browse the PC, the inbox, clipboard, or controls. The organizer approves or rejects files, then uses the Smart Inbox and receipt exports to organize what arrived.

## Disclosure draft for Devpost

> AirBridge VN development began on December 21, 2026, inside the Cosmo Hacks build window, as shown by the public Git history. During the window we released v1.5.0 and continued building. For Cosmo we are presenting the School/Community workflow and adding a classroom preset, structured class/session labels, student/group sender identification, and teacher receipt exports. AI coding assistants were used during development; the team reviewed, tested, and can explain the submitted code. No user counts, school deployments, or impact numbers are claimed unless separately measured and cited.

## Remaining risks / decisions

1. Organizer interpretation: if Cosmo treats any public release before submission as prior work requiring extra disclosure, the disclosure above already states the release and timeline. Ask organizers if uncertain before final submission.
2. One final project per participant/team: submitting AirBridge VN means not submitting Lớp 12 Hub.
3. Registration answers must say Middle/High School division and Vietnam; do not edit registration/submission without Trọng's approval.
4. README on GitHub still contains older v1.4.0/v1.5.0-local wording in places; update before final submission only with push approval.
5. Real iPhone/Windows classroom behavior is not yet measured; demo claims must separate automated/headless evidence from real-device evidence.

## Naming note (2026-12-25)

The Cosmo display name is **AirBridge VN**. This project is independent and is not affiliated with the separate AirBridge app by Fehu Marketing. Technical identifiers that remain unchanged for compatibility/history include the GitHub repository slug `airbridge`, package names such as `@airbridge/shared`, storage keys, relay hostnames, and historical release asset names. Do not rename the GitHub repository or publish a renamed release without Trọng's separate approval.

Devpost thumbnail prepared locally: `~/workspace/airbridge-vn-devpost/airbridge-vn-original-thumbnail.png` (1500×1000, original logo + real screenshot).
