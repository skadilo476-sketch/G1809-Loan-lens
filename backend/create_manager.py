"""
Create a bank manager account.  Run once (from the backend folder):

    python create_manager.py

You can run it again to add more managers. Passwords are stored hashed, never in plain text.
(It imports main.py, so the model files must be in place and MySQL must be running.)
"""
import getpass

from main import Manager, SessionLocal, hash_password


def main():
    name = input("Full name: ").strip()
    username = input("Username: ").strip().lower()
    if not name or not username:
        print("Name and username are required.")
        return

    password = getpass.getpass("Password (at least 8 characters): ")
    if len(password) < 8:
        print("Password is too short.")
        return
    if password != getpass.getpass("Repeat password: "):
        print("Passwords do not match.")
        return

    with SessionLocal() as db:
        if db.query(Manager).filter(Manager.username == username).first():
            print(f"A manager with username '{username}' already exists.")
            return
        db.add(Manager(name=name, username=username, password_hash=hash_password(password)))
        db.commit()
    print(f"Manager '{username}' created. You can now log in at login.html")


if __name__ == "__main__":
    main()
