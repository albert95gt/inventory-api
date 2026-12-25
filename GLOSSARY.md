# Inventory

Inventory management for a small shop: the stock it holds and the staff who work with it.

## Language

### Staff

**Employee**:
A person who works in the shop's warehouse and can sign in to the system. Every employee has exactly one role.
_Avoid_: User, account, member, staff member

**Role**:
The kind of work an employee does, which decides what they may do in the system. There are two roles: Admin and Keeper.
_Avoid_: Permission, group, type

**Admin**:
An employee who manages other employees: creates, deactivates and reactivates them.
_Avoid_: Administrator (in code), superuser, manager, owner

**Keeper**:
An employee who works with the stock and does not manage other employees.
_Avoid_: Storekeeper, warehouse worker, operator, staff

**Active employee**:
An employee who may sign in and use the system.

**Deactivated employee**:
An employee who may no longer sign in. Their history stays in the system and their username stays taken.
_Avoid_: Deleted employee, disabled user, archived employee

**Deactivation**:
An admin's act of turning an active employee into a deactivated employee, which also ends all of that employee's sessions.
_Avoid_: Deletion, removal, ban, block

**Reactivation**:
An admin's act of turning a deactivated employee back into an active employee. Earlier sessions do not come back.
_Avoid_: Restore, undelete, unblock

### Signing in

**Username**:
The name an employee signs in with. It is unique among all employees, deactivated ones included, and its letter case does not matter.
_Avoid_: Login, email, handle

**Session**:
The period during which an employee is signed in on one device. It starts at sign-in and ends at sign-out, at deactivation, or after a fixed lifetime.
_Avoid_: Login, token, connection
