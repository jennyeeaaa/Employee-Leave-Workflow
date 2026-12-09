# Employee Leave Request and Approval Workflow

A CS-24 web application built with Node.js and Express for online leave filing, Philippine working-day computation, Department Head review, HR final approval, and leave reporting.

**Live URL:** Pending Render deployment.
**Local URL:** http://localhost:3000

## 1. Project title, description and status

This system replaces paper-based leave forms with a role-based web workflow. Employees file requests and view balances; Department Heads review requests from their own departments; HR performs final approval and manages leave credits; System Admin manages departments, employee records and accounts.

## 2. Problem statement, objectives and intended users

Paper-based leave processing can delay approvals and lead to incorrect leave-balance calculations.

Objectives:
- Make leave filing easier and faster.
- Calculate working leave days while excluding weekends and Philippine public holidays.
- Route requests through Department Head review followed by HR final approval.
- Maintain leave balances, approval history, notifications, calendars and reports.

Intended users: Employee, Department Head, HR Staff and System Administrator.

## 3. Features

- Role-aware login, employee registration and password management.
- Leave request creation, editing and cancellation while awaiting first review.
- Philippine holiday lookup using Nager.Date; weekends and PH public holidays are excluded from leave-day computation.
- Department Head approval/rejection followed by HR final approval/rejection.
- Leave balance deduction after final HR approval.
- Leave calendar, personal and company reports, XLSX export and print view.
- In-app notifications and email notification integration.
- Employee directory, department management, account activation/deactivation and admin account tools.
- Responsive HTML/CSS/JavaScript frontend.

Screenshots to capture after running the app are listed in `docs/screenshots/README.md`. The `public/compare.html` page contains the AI-slop vs engineered comparison preview; replace the preview with real same-size desktop and phone screenshots before presentation.

## 4. Tech stack

| Area | Technology |
|---|---|
| Language/runtime | JavaScript, Node.js 22 LTS or newer |
| Web framework | Express 5 |
| Database | SQLite via better-sqlite3 |
| Frontend | HTML, CSS, browser JavaScript, Tailwind CSS 4 |
| Authentication | express-session, bcryptjs |
| External services | Nager.Date API, Resend Email API |
| Testing | Node.js built-in `node:test` and `node:assert` |
| Hosting target | Render free Web Service (deployment pending) |

## 5. System architecture

See [`docs/architecture.html`](docs/architecture.html) or open `/architecture.html` in the running system. It describes users, hosting, frontend, backend, data, external APIs, deployment pipeline and the leave-submission and approval runtime flows.

## 6. Course topics map

| ELEC 3 topic | Where it is used |
|---|---|
| Variables, constants, data types, operators, conditionals, loops, arrays and objects | `src/services/holidays.js` â€” `calculateLeaveDays`; route validation and report totals in `src/routes/leaves.js` |
| Functions, parameters and return values | `src/services/holidays.js` â€” `isValidISODate`, `getPhHolidays`, `calculateLeaveDays`; `src/services/leave-validation.js` â€” `validateLeaveForm` |
| Arrow functions and built-in array/object methods | Services and route handlers use `.map()`, `.filter()`, `.forEach()`, `.find()` and object destructuring |
| Callback functions | `src/middleware/request-logger.js` â€” `mkdir()` and `appendFile()` callbacks; EventEmitter listener `request:logged` |
| Synchronous and asynchronous code | Synchronous date-format validation and SQLite queries; asynchronous Nager.Date and Resend API requests |
| Blocking vs non-blocking | Request log writes use callback-based `fs.appendFile`; API calls use non-blocking `fetch` with timeouts |
| Promises `.then()`, `.catch()`, `.finally()` and async/await | `src/services/email.js` is called with a Promise chain in `src/routes/leaves.js`; holiday and route operations use async/await |
| Error handling: throw, try/catch/finally and async errors | `src/services/holidays.js`, route handlers, `src/middleware/error-handler.js` |
| ES Modules and CommonJS awareness | All application modules use `import`/`export`; dependencies are imported as ES module packages in `src/` |
| npm and package.json | `package.json` defines `prestart`, `start`, `dev`, `test`, `seed`, `create-admin`, and Tailwind scripts |
| Built-in modules: fs, path, events, zlib, url | `src/middleware/request-logger.js`; `src/app.js`; XLSX helpers in route modules; `fileURLToPath` in `src/app.js` and `src/db/db.js` |
| Web server, HTTP methods, REST and JSON | `src/app.js` and `src/routes/*.js`; `/api` endpoints listed below |
| Middleware and request-response cycle | `src/app.js` â€” JSON/urlencoded parsers, session, request logger, account status check, not-found and error middleware |
| Git and GitHub | Group repository, branches, pull requests and contributor history |

## 7. RESTful API

All API responses use JSON. Error responses expose a consistent `error` property while retaining `message` for the existing frontend.

| Method | Path | Description | Request body | Sample response | Required role |
|---|---|---|---|---|---|
| POST | `/api/auth/register` | Register employee: `{full_name,email,password,role:"employee"}` | `{full_name,email,password,role:"employee"}` | `{message:"Employee account created successfully!",userId:12}` | Public, verified employee only |
| POST | `/api/auth/login` | Login: `{email,password}` | `{email,password}` | `{accountType:"user",user:{id,email,role}}` | Public |
| POST | `/api/auth/logout` | End current session | `â€”` | `{message:"Success."}` | Signed-in user |
| GET | `/api/auth/me` | Current signed-in user | `â€”` | `{resource data; list endpoints return an array/object}` | Signed-in user |
| GET | `/api/auth/current-user` | Current user details | `â€”` | `{resource data; list endpoints return an array/object}` | Signed-in user |
| POST | `/api/auth/admin-login` | Admin login: `{email,password}` | `â€”` | `{message:"Success."}` | Public |
| GET | `/api/auth/admin-me` | Current admin | `â€”` | `{resource data; list endpoints return an array/object}` | System Admin |
| POST | `/api/auth/admin-logout` | End admin session | `â€”` | `{message:"Success."}` | System Admin |
| POST | `/api/auth/admin-create-user` | Create HR/Department Head account | `{full_name,email,password,role,department}` | `{message:"Success."}` | System Admin |
| GET | `/api/auth/admin-users` | List managed accounts | `â€”` | `{resource data; list endpoints return an array/object}` | System Admin |
| PATCH | `/api/auth/admin-users/:id` | Update account details | `{validated fields for this resource}` | `{message:"Updated successfully."}` | System Admin |
| PATCH | `/api/auth/admin-users/:id/status` | Activate/deactivate account | `{validated fields for this resource}` | `{message:"Updated successfully."}` | System Admin |
| POST | `/api/auth/admin-users/:id/reset-password` | Reset a user's password | `{new_password}` | `{message:"Success."}` | System Admin |
| POST | `/api/auth/change-password` | Change own password | `{current_password,new_password}` | `{message:"Success."}` | Signed-in user |
| GET | `/api/leaves/history` | Current user's leave history | `â€”` | `{resource data; list endpoints return an array/object}` | Signed-in user |
| GET | `/api/leaves/balance` | Current user's leave balances | `â€”` | `{resource data; list endpoints return an array/object}` | Signed-in user |
| POST | `/api/leaves` | Create: `{leave_type,start_date,end_date,reason}` | `{leave_type,start_date,end_date,reason}` | `{requestId:12,totalDays:2,status:"Pending Department Head"}` | Signed-in user |
| GET | `/api/leaves/:id` | Read one request (role/ownership scoped) | `â€”` | `{resource data; list endpoints return an array/object}` | Owner, Department Head, HR, Admin |
| PUT | `/api/leaves/:id` | Edit a request awaiting Department Head review | `{validated fields for this resource}` | `{message:"Updated successfully."}` | Request owner |
| DELETE | `/api/leaves/:id` | Cancel a request awaiting Department Head review | `â€”` | `204 No Content` | Request owner |
| GET | `/api/leaves/pending-department` | Department Head queue | `â€”` | `{resource data; list endpoints return an array/object}` | Department Head |
| POST | `/api/leaves/:id/department-review` | `{decision,remarks}` | `{decision,remarks}` | `{message:"Success."}` | Department Head |
| GET | `/api/leaves/pending-hr` | HR queue | `â€”` | `{resource data; list endpoints return an array/object}` | HR Staff |
| POST | `/api/leaves/:id/hr-review` | `{decision,remarks}` | `{decision,remarks}` | `{message:"Success."}` | HR Staff |
| GET | `/api/leaves/calendar` | Approved leave calendar | `â€”` | `{resource data; list endpoints return an array/object}` | Signed-in user |
| GET | `/api/leaves/report` | Personal leave usage report | `â€”` | `{resource data; list endpoints return an array/object}` | Signed-in user |
| GET | `/api/leaves/company-report` | Company report with filters | `â€”` | `{resource data; list endpoints return an array/object}` | HR/Admin; Department Head scoped |
| GET | `/api/leaves/company-report.xlsx` | Download XLSX report | `â€”` | `{resource data; list endpoints return an array/object}` | HR/Admin; Department Head scoped |
| GET | `/api/leaves/notifications` | Notification list | `â€”` | `{resource data; list endpoints return an array/object}` | Signed-in user |
| POST | `/api/leaves/notifications/:id/read` | Mark one notification read | `â€”` | `{message:"Success."}` | Signed-in user |
| POST | `/api/leaves/notifications/read-all` | Mark all notifications read | `â€”` | `{message:"Success."}` | Signed-in user |
| GET | `/api/leaves/leave-credit-settings` | Read annual credits | `â€”` | `{resource data; list endpoints return an array/object}` | HR Staff |
| PUT | `/api/leaves/leave-credit-settings` | Update annual credits | `{validated fields for this resource}` | `{message:"Updated successfully."}` | HR Staff |
| GET | `/api/employees` | List employee directory | `â€”` | `{resource data; list endpoints return an array/object}` | System Admin |
| GET | `/api/employees/:id` | Read one employee | `â€”` | `{resource data; list endpoints return an array/object}` | System Admin |
| POST | `/api/employees` | Add employee directory record | `{employee_number,full_name,email,department,status}` | `{message:"Success."}` | System Admin |
| PUT | `/api/employees/:id` | Update employee directory record | `{validated fields for this resource}` | `{message:"Updated successfully."}` | System Admin |
| DELETE | `/api/employees/:id` | Deactivate employee record/account | `â€”` | `204 No Content` | System Admin |
| POST | `/api/employees/import-xlsx` | Import employee spreadsheet | `â€”` | `{message:"Success."}` | System Admin |
| GET | `/api/departments` | List departments | `â€”` | `{resource data; list endpoints return an array/object}` | System Admin |
| POST | `/api/departments` | Create department: `{name}` | `{name}` | `{message:"Success."}` | System Admin |
| PUT | `/api/departments/:id` | Update department | `{validated fields for this resource}` | `{message:"Updated successfully."}` | System Admin |
| PUT | `/api/departments/:id/head` | Assign Department Head | `{validated fields for this resource}` | `{message:"Updated successfully."}` | System Admin |
| DELETE | `/api/departments/:id` | Deactivate department | `â€”` | `204 No Content` | System Admin |
| GET | `/api/holidays?year=2026` | Philippine public holidays | `â€”` | `{resource data; list endpoints return an array/object}` | Public API proxy |

Example success response for a leave request: `{ "message": "Leave request submitted successfully!", "requestId": 12, "totalDays": 2, "status": "Pending Department Head" }`.

Example error response: `{ "error": "Enter valid leave dates.", "message": "Enter valid leave dates." }`.

## 8. External APIs

| API | Link | Purpose | Key required |
|---|---|---|---|
| Nager.Date | https://date.nager.at/ | Philippine public holidays used by the server to exclude holidays from leave-day calculations. Results are cached for 24 hours; requests have a timeout and friendly failure response. | No |
| Resend | https://resend.com/docs/api-reference/emails/send-email | Sends email notifications created by the approval workflow. If no key is configured, the app reports simulated mode and keeps in-app notifications working. | Yes: `RESEND_API_KEY`; sender must be configured/verified for real delivery |

No payment provider is integrated because CS-24 does not collect money. Nager.Date currently uses the v3 endpoint specified in the course guide; check its current API documentation before January 2027 because the guide warns that v3 is scheduled to end on 31 January 2027.

## 9. Installation and run

Requirements: Node.js 22 LTS or newer and npm.

```bash
npm install
cp .env.example .env
npm run seed
npm start
```

On Windows PowerShell, use `Copy-Item .env.example .env` and `npm.cmd` if the PowerShell execution policy blocks `npm.ps1`.

Development mode (Node.js reads `.env` and restarts on file changes):

```bash
npm run dev
```

Open http://localhost:3000. `npm start` runs `prestart` automatically, which installs dependencies before starting the app.

## 10. Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `SESSION_SECRET` | Production | Long random secret for signed session cookies |
| `PORT` | Hosting platform | Port supplied by the host; defaults to 3000 locally |
| `DB_PATH` | Optional | Absolute path to the SQLite database file |
| `RESEND_API_KEY` | Optional for in-app mode; required for real email | Resend API key; never commit it |
| `EMAIL_FROM` | Optional | Verified sender address for Resend |
| `APP_BASE_URL` | Optional | Public URL used in deployment documentation |
| `SEED_DEMO_PASSWORD` | Optional | Password for fictional sample accounts; change before public demo |
| `SEED_ADMIN_NAME`, `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` | Optional, all three together | Create a System Admin during first seed; no default admin password is shipped |
| `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Optional | Create an admin using `npm run create-admin`; password must be at least 12 characters |
| `AUTO_SEED` | Optional | Set to `false` to disable first-boot sample seeding |

Copy `.env.example` to `.env`. Never commit `.env`, API keys, passwords or database files.

## 11. Database setup and sample data

SQLite schema is initialized by `src/db/db.js`. Main tables: `users`, `system_admins`, `employee_directory`, `departments`, `leave_types`, `leave_balances`, `leave_requests`, `approvals`, `notifications`, and `leave_credit_settings`.

Run `npm run seed` to add fictional demo data. The seed is repeatable and uses a marker to avoid duplicate demo inserts. On a fresh database, the application also seeds automatically on first boot unless `AUTO_SEED=false`, which helps restore demo data on hosts with ephemeral storage.

Expected initial seed counts:

| Table / role | Seed count |
|---|---:|
| Employee accounts | 20 |
| Department Head accounts | 20 |
| HR Staff accounts | 20 |
| Total regular users | 60 |
| Employee directory | 20 |
| Departments | 21 (20 demo departments + Human Resources) |
| Leave requests | 20 |
| Approval records | 25 |
| Notifications | 20 |
| Leave balances | 180 (60 users Ã— 3 leave types) |
| Lookup leave types / credit settings | 3 each |
| System Admin accounts | 0 by default; 1 if optional admin seed variables are configured |

Demo accounts (fictional): `employee01@example.test`, `head01@example.test`, and `hr01@example.test`. Default demo password: `DemoPass123!` (or the value of `SEED_DEMO_PASSWORD`). Change it before sharing a public demo. All passwords are stored as bcrypt hashes. No predictable System Admin account is created by default. To create one safely, set `SEED_ADMIN_NAME`, `SEED_ADMIN_EMAIL`, and `SEED_ADMIN_PASSWORD` before the first seed, or use `ADMIN_NAME`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` with `npm run create-admin`.

## 12. Testing

Run:

```bash
npm test
```

The Node.js built-in test runner covers ISO date validation, working-day calculation, weekend/holiday exclusion, invalid date ranges, mocked Nager.Date success and failure, mocked Resend success/failure, API success/validation/not-found/authentication responses, and AI-slop vs engineered validation behavior.

Save live output for the documentation:

```bash
npm test > docs/test-results.txt 2>&1
```

Capture a terminal screenshot after the tests pass and save it as `docs/screenshots/test-results.png`. Tests use mocked external API calls and do not require internet access.

## 13. Deployment

Target platform: Render Free Web Service. Deployment is pending until the group creates the service and verifies the live URL.

- Build command: `npm install && npm run build:css`
- Start command: `npm start`
- Set `SESSION_SECRET`, `RESEND_API_KEY` (if real email is required), `EMAIL_FROM`, `APP_BASE_URL`, and any `DB_PATH` in the host's environment settings.
- Test registration, login, leave submission, Department Head review, HR final approval, holiday calculation, reports and email behavior on the live URL.
- Put the final live URL in this README, GitHub repository About box and group sign-up sheet.

Render free web services do not provide a permanent local disk. The app automatically seeds fictional sample data if the SQLite database is empty, but changes may be lost after restart/redeploy. For durable real records, configure a persistent disk or migrate to a hosted database before production use. Do not use real personal data in the demo.

## 14. AI Slop vs. engineered comparison

Open `/compare.html`. The deliberately weak draft is isolated in `ai-slop/leave-request.js` and is never imported by the production app. The engineered workflow uses `src/services/leave-validation.js`, server-side holiday computation, role checks and API error handling.


The comparison page includes the required rows: code structure, readability, validation, error handling, security, accessibility, responsiveness, performance, tests and documentation. The automated comparison is in `test/ai-slop-comparison.test.js`. Actual browser screenshots of the AI Slop draft and engineered version are displayed on the comparison page using matching desktop and phone viewport sizes. Screenshot evidence is stored in `docs/screenshots/`.


## 15. AI usage disclosure

ChatGPT was used as a coding and documentation assistant for reviewing requirements, suggesting refactoring, generating test cases and drafting documentation. The group must review, run, understand and be able to explain every final code change. No AI-generated code should be accepted without manual review and testing.

## 16. Contributors

| Name | GitHub Username | Contribution |

| Jenny Flores | [@jennyeeaaa](https://github.com/jennyeeaaa) | Lead Developer â€“ handled the main system development, implementation, integration, and testing. |
| Liezelle Mangunay | [@mangunayliezelle18-cmd](https://github.com/mangunayliezelle18-cmd) | Added team member names to the project README. |
| Jubelle Kate A. Pridas | [@jubellekateganda](https://github.com/jubellekateganda) | Updated the README with author information. |
