
describe('Employee Leave System', () => {
    test('should calculate leave days correctly', () => {
        const startDate = new Date('2026-12-15');
        const endDate = new Date('2026-12-16');

        const totalDays =
            Math.floor((endDate - startDate) / (1000 * 60 * 60 * 24)) + 1;

        expect(totalDays).toBe(2);
    });

    test('should reject invalid leave dates', () => {
        const startDate = new Date('2026-12-20');
        const endDate = new Date('2026-12-18');

        expect(endDate < startDate).toBe(true);
    });

    test('should detect insufficient leave balance', () => {
        const remainingDays = 1;
        const requestedDays = 2;

        expect(requestedDays > remainingDays).toBe(true);
    });
});
