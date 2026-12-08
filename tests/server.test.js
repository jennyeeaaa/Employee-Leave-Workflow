
const request = require('supertest');
const app = require('../server');

describe('Employee Leave System API', () => {

    test('should redirect the home page to login', async () => {
        const response = await request(app).get('/');

        expect(response.statusCode).toBe(302);
        expect(response.headers.location).toBe('/login.html');
    });

    test('should prevent unauthorized access to HR approval', async () => {
        const response = await request(app)
            .get('/api/leaves/pending-hr');

        expect(response.statusCode).toBe(401);
        expect(response.body.message).toBe('Please log in first.');
    });

    test('should prevent password reset without a System Admin session', async () => {
        const response = await request(app)
            .post('/api/auth/admin-users/1/reset-password')
            .send({ new_password: 'temporary123' });

        expect(response.statusCode).toBe(401);
        expect(response.body.message).toBe('Admin access required.');
    });

});
