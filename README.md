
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

- User Registration and Login
- Employee Leave Request
- Leave History
- Leave Balance Computation
- Department Head Approval
- HR Final Approval
- Automatic Leave Balance Deduction
- Invalid Date Validation
- Insufficient Leave Balance Validation
- Role-Based Access Control

## Technologies Used

- Node.js
- Express.js
- SQLite
- Better-SQLite3
- HTML
- CSS
- JavaScript
- Express Session
- Bcrypt.js
- Jest
- Supertest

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

## How to Run the System

Start the server:

   npm start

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

## Project Status

The system has been developed and tested locally. Manual workflow testing and five automated tests have been completed successfully.
