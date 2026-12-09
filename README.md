IV-BSIT C
MANGUNAY, LIEZELLE P.
FLORES, JENNY S.
PRIDAS, JUBELLE KATE A.
# Employee Leave Request and Approval Workflow

## Project Description

The Employee Leave Request and Approval Workflow is a web-based system developed using Node.js. It allows employees to submit leave requests online, monitor their leave balances, and track the status of their applications.

The system also provides an approval process where the Department Head reviews leave requests first, followed by the HR staff for final approval.

## Objectives

- Make leave filing easier and faster.
- Reduce manual processing of leave applications.
- Automatically calculate leave days and balances.
- Provide a clear approval workflow.
- Allow employees to monitor their leave history and balances.

## User Roles

1. Employee
   - Register and log in.
   - Submit leave requests.
   - View leave history.
   - View leave balances.

2. Department Head
   - View pending leave requests from their department.
   - Approve or reject leave requests.

3. HR Staff
   - View requests approved by the Department Head.
   - Give final approval or reject requests.
   - Ensure sufficient leave balance before approval.

## Main Features

- One Main Login Page for System Admin, Department Head, HR Staff, and Employee
- Automatic role-based redirect to the appropriate dashboard
- User Registration
- Employee Leave Request
- Leave History
- Leave Balance Computation
- Approved Leave Calendar
- Balance and Usage Report
- In-App Notifications (unread count, notification history, mark as read)
- HR Leave Credits Settings (HR can update annual credits while preserving used days and leave history)
- Department Head Approval
- HR Final Approval
- Automatic Leave Balance Deduction
- Invalid Date Validation
- Insufficient Leave Balance Validation
- Role-Based Access Control
- Department Master List and one Department Head assignment per department
- Employee Master List with Has Account / No Account status
- Admin creation of Department Head and HR Staff accounts
- Account activation and deactivation
- Change Password for all signed-in accounts
- System Admin password reset for existing user accounts
- Company Leave Reports with date, department, employee, and status filters
- Department-scoped Department Head reports and approval history
- Excel (.xlsx) export with Leave Requests and Leave Balances worksheets
- Print-ready report for saving as PDF

## Technologies Used

- Node.js
- Express.js
- SQLite
- Better-SQLite3
- HTML
- CSS
- Tailwind CSS
- JavaScript
- Express Session
- Bcrypt.js
- Jest
- Supertest

## Annual Leave Credit Policy

The sample starting policy is 15 days per year for Vacation Leave, 15 days per year for Sick Leave, and 15 days per year for Emergency Leave. This is an illustrative company policy for the project, not a universal legal entitlement. HR can change these values from **HR Leave Credits Settings** on the dashboard. When credits are updated, existing used days and leave request history are preserved; total credits are updated to the new policy value.

## Leave Types

- Vacation Leave
- Sick Leave
- Emergency Leave

## Installation

1. Clone or download the project repository.
2. Open the project folder in Visual Studio Code.
3. Open the terminal.
4. Install the dependencies:

   npm install

   On Windows PowerShell, use `npm.cmd install` if PowerShell blocks `npm.ps1`.

## How to Run the System

Start the server:

   npm start

   On Windows PowerShell, use `npm.cmd start` if PowerShell blocks `npm.ps1`.

Open your browser and visit:

   http://localhost:3000

## How to Run Automated Tests

Run the following command:

   npm test

The project includes Jest and Supertest automated tests for leave calculations, invalid dates, insufficient leave balance, home page redirection, and unauthorized HR access.

## Database

The system uses SQLite to store:

- User accounts
- Leave types
- Leave balances
- Leave requests
- Approval records
- User notifications and read/unread status\n- Department master list and Department Head assignments

## Login and Password Management

All account roles use the same main login page at `/login.html`. The system checks the account credentials and sends the System Admin to the Admin Dashboard. Employees, Department Heads, and HR Staff use the role-aware user dashboard, which displays the modules allowed for each role.

Every signed-in account can open **Change Password** and must provide the current password. The System Admin can also open **Account Management**, choose **Reset Password** beside an existing user account, and set a new temporary password for that account.

The former `/admin-login.html` address redirects to the main login page.

## Administrator Account Setup

1. Sign in using the existing System Admin account.
2. Open **Account Management** from the Admin Dashboard.
3. Under **Create Higher-Level Account**, enter the person's name, email, role, department, and temporary password.
4. Choose **Department Head** to create and automatically assign the head to the selected department. Only departments without an assigned head can be selected.
5. Choose **HR Staff** to create an HR account. HR accounts are not assigned as Department Heads.
6. Manage account activation and deactivation in the Existing Accounts table. Deactivating a Department Head clears that department's assignment so another active head can be assigned.

Department Management also links directly to Account Management. Existing active Department Head accounts are automatically connected to their matching department during database initialization when that department has no assigned head.

## Dashboard Design

The System Admin dashboard now uses the same wider LeaveFlow dashboard layout as the Employee, Department Head, and HR dashboard. Dashboard cards and navigation adapt to desktop and mobile screen sizes.

## Additional Feature Pages

- `leave-calendar.html` displays approved leave schedules by month.
- `leave-report.html` summarizes the signed-in user's leave credits and approved usage.
- `notifications.html` displays approval and review notifications, including unread status.
- `hr-leave-settings.html` allows HR staff to view and update annual leave credits.

## Notification Workflow

- Employees receive a notification when their request is approved or rejected.
- Department Heads receive notifications for new requests in their department.
- HR staff receive notifications when a request is forwarded for final HR review.
- HR leave requests are sent to Department Heads for review.
- Users can view their notification history and mark notifications as read.

## Project Status

The project includes the main leave request and approval workflow, leave balance computation, leave history, approved leave calendar, balance and usage report, and in-app notifications. Run the automated tests with `npm test` after installing dependencies.
README updated by Jubelle Kate A. Pridas
