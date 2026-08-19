import sqlite3

conn = sqlite3.connect('tasky_data.db')

c = conn.cursor()

# c.execute("""CREATE TABLE tasks (
#             TaskID integer PRIMARY KEY,
#             Name text NOT NULL,
#             --text works for emoji
#             Category text NOT NULL,
#             Due text NOT NULL,
#             Priority integer NOT NULL,
#             Size integer NOT NULL,
#             PointValue integer
#         )""")

#c.execute("DELETE FROM tasks WHERE TaskID=0")
#for the TaskID if you put in NULL instead of an int it will auto generate the primary key
#having the list of variables prevents the data from getting messed up if the order of columns ever gets changed
#c.execute("INSERT INTO tasks (TaskID, Name, Category, Due, Priority, Size, PointValue) VALUES (0, 'HW#2 - ML', '🎓', '6/15', 8, 7, NULL)")

c.execute("SELECT * FROM tasks WHERE Category='🎓'")
print(c.fetchone())

conn.commit()

conn.close()
