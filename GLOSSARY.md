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
An employee who manages other employees and products, and who may record corrections in addition to everything a keeper may do.
_Avoid_: Administrator (in code), superuser, manager, owner

**Keeper**:
An employee who views products, stock levels and stock movements and records receipts and write-offs. A keeper does not manage employees or products and does not record corrections.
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

### Stock

**Product**:
A kind of merchandise the shop keeps in stock, identified by its SKU.
_Avoid_: Item, goods, article

**SKU**:
The code that identifies a product. It is unique among all products and its letter case does not matter.
_Avoid_: Article number, code, part number

**Unit**:
The unit in which a product's quantity is counted. The only unit is pieces (pcs), so every quantity is a whole number.
_Avoid_: UOM, measure

**Stock movement**:
A recorded change to a product's stock: a receipt, a write-off or a correction. Once recorded, it can never be changed or removed.
_Avoid_: Transaction, operation, entry

**Receipt**:
A stock movement that brings a quantity of a product into the warehouse.
_Avoid_: Incoming, arrival, goods-in

**Write-off**:
A stock movement that takes a quantity of a product out of the warehouse. It can never take more than the stock level.
_Avoid_: Issue, outgoing, consumption, dispatch

**Correction**:
A stock movement that increases or decreases a product's stock to fix an earlier mistake or a discrepancy, always with a stated reason.
_Avoid_: Adjustment, fix, reversal

**Stock level**:
The quantity of a product currently in the warehouse: the sum of all its stock movements. It is never negative.
_Avoid_: Balance, quantity on hand, remainder

**Reorder point**:
The stock level below which a product should be ordered again.
_Avoid_: Minimum stock, threshold, min level

**Needs reorder**:
Said of a product whose stock level is below its reorder point.
_Avoid_: Low stock, shortage
