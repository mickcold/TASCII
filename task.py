import datetime as dt
import sqlite3

conn = sqlite3.connect('tasky_data.db')
c = conn.cursor()


#this class will be obsolete once I implement the database (SQLite)
#however, the functions are still useful and can be adapted to work with the db
class Task:

    #when calling a function like this on an object (test1.gen_point_value(...)) it passes the instance in so it looks more like this: Task.gen_point_value(test1, ...)
    def gen_point_val(self, due, size, priority):
        #if daily or none is due then 
        c_day = dt.date.today()
        due_date = dt.datetime.strptime(f"{due};{c_day.year}", "%m/%d;%Y").date()
        num_days = due_date - c_day
        pv = (size * 30) + ((priority ** 2) * num_days.days)
        return pv

    #def edit
        #editing the properties of the task

    #def complete_task
        #add point_value to the "wallet" of the user
        #and removes the task from the db

    #def load_tasks
        #retrieves the tasks from where they're stored in memory

    def create_task(self):
        #takes in some inputs from the user and then sends them into the db
        #collect info with prompts
        tname = eval(input("Enter a task name: "))
        while len(tname) != 0:
            tname = eval(input("Enter a task name: "))
        cat = eval(input("Enter a single emoji for the category: "))
        while 2 > len(cat) != 0:
            cat = eval(input("Enter a single emoji for the category: "))
        
        dd = input("Enter the deadline as MM/DD: ")
        while 5 > len(cat) > 2:
            dd = input("Enter the deadline as MM/DD: ")
        prio = eval(input("Enter the priority level; 1 = super low and 5 = super high: "))
        while 5 > prio > 0:
            prio = eval(input("Enter the priority level; 1 = super low and 5 = super high: "))
        
        #on the web design end make this a knob/slider that shows the amount of time each value is roughly
        ts = eval(input("Enter the time sink/size of the task; 1 = 10-30mins and 10 = 15+hrs: "))
        while 11 > prio > 0:
            ts = eval(input("Enter the time sink/size of the task; 1 = 10-30mins and 10 = 15+hrs: "))

        pval = self.gen_point_val(dd, ts, prio)
        insert = "INSERT INTO tasks (TaskID, Name, Category, Due, Priority, Size, PointValue) VALUES (?, ?, ?, ?, ?, ?, ?)"
        #adds the task with user specified details
        c.execute(insert, (None, tname, cat, dd, prio, ts, pval))
