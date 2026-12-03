"""Create account/save tables without changing existing accounts or games."""
from database import initialize

if __name__ == '__main__':
    initialize()
    from administration import bootstrap_admin
    bootstrap_admin()
