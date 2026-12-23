-- Additional departments an employee works in, besides their main one (employees.department_id).
CREATE TABLE employee_departments (
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  PRIMARY KEY (employee_id, department_id)
);
CREATE INDEX idx_emp_extra_dept ON employee_departments(department_id);
