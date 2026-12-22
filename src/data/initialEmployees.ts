import { EmployeeAccount } from '../types';

export const INITIAL_EMPLOYEES: EmployeeAccount[] = [
  {
    id: "EMP-001",
    uid: "uid-emp-001",
    name: "Jade Sumalinog",
    email: "jade.gelv8@gmail.com",
    branchName: "GELV INC Advertising",
    branchCode: "GELV-01",
    role: "Admin Assistant",
    adminDbAccess: true,
    department: "HQ Administration",
    phone: "+63 969 036 7593",
    status: "Active",
    authProvider: "password",
    tempPassword: "Tokikaze@1",
    createdAt: "2025-01-10T08:00:00.000Z",
    lastLogin: new Date().toISOString(),
    recoveryNote: "HQ Admin account for GELV INC Advertising location."
  }
];
