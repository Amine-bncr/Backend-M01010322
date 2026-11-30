// ======================================================================
// CST3144 back-end: Express REST API connected to MongoDB Atlas
// ======================================================================

// Load the MongoDB login details from config.env (git-ignored).
// On Render the same four values are set as environment variables instead.
require("dotenv").config({ path: "./config.env" });

var express = require("express");
var cors = require("cors");
var path = require("path");
// Native MongoDB driver (Mongoose is not allowed in this coursework).
// ObjectId is needed to look up a teacher by MongoDB's _id.
var { MongoClient, ObjectId } = require("mongodb");

var app = express();

// ---------- Config ----------
// Build the connection string from the four parts stored in config.env,
// so the password is never written in the code.
var mongoUri =
    process.env.MONGODB_PREFIX +
    process.env.MONGODB_USERNAME + ":" +
    process.env.MONGODB_PASSWORD +
    process.env.MONGODB_URL;

var DB_NAME = "CourseworkDB";
var LESSONS_COLLECTION = "Lessons";
var ORDERS_COLLECTION = "Orders";
var TEACHERS_COLLECTION = "Teachers";

// Render gives the server a port through process.env.PORT. Locally we use 3000.
var PORT = process.env.PORT || 3000;

// Starter lessons, only inserted if the Lessons collection is empty.
// The collection already holds all 10 lessons, so this does not run any more.
var SEED_LESSONS = [
    { Id: "CST3144", subject: "Full Stack Development", location: "Room 101", price: 10, availability: 5, image: "full-stack.jpg" },
    { Id: "CST3145", subject: "Business Intelligence", location: "Room 102", price: 20, availability: 5, image: "business-intelligence.jpg" },
    { Id: "CST3146", subject: "AI", location: "Room 103", price: 10, availability: 5, image: "ai.jpg" }
];

var client;   // the MongoDB client
var db;       // the CourseworkDB database, set once the connection succeeds

// ---------- Middleware (order matters: Express runs these from top to bottom) ----------

// cors: allows the front-end (on GitHub Pages) to call this server
// even though it is on a different address.
app.use(cors());

// express.json: reads JSON sent in a request body and puts it in req.body
// (needed by the POST and PUT routes).
app.use(express.json());

// 1. Logger: placed first so that EVERY request is logged.
// It prints the time, the method (GET, POST, PUT) and the URL.
// These lines appear in the Render logs. next() passes the request on.
app.use(function (req, res, next) {
    console.log(new Date().toISOString() + " | " + req.method + " " + req.url);
    next();
});

// ---------- Routes ----------
// All routes go above the static files and the final 404 handler,
// otherwise the 404 handler would answer first.

// GET /lessons: returns all the lessons as JSON.
app.get("/lessons", function (req, res) {
    db.collection(LESSONS_COLLECTION)
        .find()
        .toArray()
        .then(function (lessons) {
            res.status(200).json(lessons);
        })
        .catch(function (err) {
            console.error("Error retrieving lessons:", err);
            res.status(500).json({ error: "Failed to retrieve lessons" });
        });
});

// POST /orders: saves a new order in the Orders collection.
// The body holds the name, phone and the cart (lesson IDs and quantities).
app.post("/orders", async function (req, res) {
    try {
        const result = await db.collection(ORDERS_COLLECTION).insertOne(req.body);
        res.status(201).json(result);   // 201 = created
    } catch (err) {
        console.error("Error saving order:", err);
        res.status(500).json({ error: "Failed to save order" });
    }
});

// PUT /lessons/:id: updates any field(s) of one lesson (found by its Id).
// The front-end uses it after an order to set the new availability.
app.put("/lessons/:id", async function (req, res) {
    try {
        const updates = { ...req.body };   // copy of the fields sent by the client
        delete updates._id;                // _id can't be changed

        if (Object.keys(updates).length === 0) {
            return res.status(400).json({ error: "No fields to update" });
        }

        // keep the numeric fields as numbers
        if (updates.availability !== undefined) updates.availability = Number(updates.availability);
        if (updates.price !== undefined) updates.price = Number(updates.price);
        if (Number.isNaN(updates.availability) || Number.isNaN(updates.price)) {
            return res.status(400).json({ error: "availability and price must be numbers" });
        }

        // $set changes only the fields that were sent, so any attribute can be updated
        const result = await db.collection(LESSONS_COLLECTION).updateOne(
            { Id: req.params.id },
            { $set: updates }
        );

        // no lesson with that Id
        if (result.matchedCount === 0) {
            return res.status(404).json({ error: "Lesson not found" });
        }

        res.status(200).json({ message: "Lesson updated successfully", result: result });
    } catch (err) {
        console.error("Error updating lesson:", err);
        res.status(500).json({ error: "Failed to update lesson", details: err.message });
    }
});

// GET /enrolment/:lessonid: returns how many spaces have already been bought
// for one lesson, by adding up the quantities in all the orders.
app.get("/enrolment/:lessonid", async function (req, res) {
    try {
        const lessonId = req.params.lessonid;

        // check the lesson exists first (otherwise a typo would just return 0)
        const lesson = await db.collection(LESSONS_COLLECTION).findOne({ Id: lessonId });
        if (!lesson) {
            return res.status(404).json({ error: "Lesson not found" });
        }

        // find every order that contains this lesson in its items array
        const orders = await db.collection(ORDERS_COLLECTION)
            .find({ "items.lessonId": lessonId })
            .toArray();

        // an order can contain several lessons, so only add the matching items
        let total = 0;
        for (const order of orders) {
            for (const item of order.items) {
                if (item.lessonId === lessonId) {
                    total += item.quantity;
                }
            }
        }

        res.json({ lessonId: lessonId, subject: lesson.subject, enrolment: total });
    } catch (err) {
        console.error("Error getting enrolment:", err);
        res.status(500).json({ error: "Failed to get enrolment" });
    }
});

// GET /search?q=text: searches the subject, location, price and availability
// at once, so the user does not choose which attribute to search.
app.get("/search", async function (req, res) {
    try {
        // text after ?q=, lower case so the search ignores capital letters
        const q = (req.query.q || "").trim().toLowerCase();

        const lessons = await db.collection(LESSONS_COLLECTION).find().toArray();

        // keep a lesson if the text appears in at least one of the four fields
        // (String() is needed because price and availability are numbers)
        const results = lessons.filter(function (lesson) {
            return [lesson.subject, lesson.location, lesson.price, lesson.availability]
                .some(function (value) {
                    return String(value).toLowerCase().includes(q);
                });
        });

        res.json(results);
    } catch (err) {
        console.error("Error searching lessons:", err);
        res.status(500).json({ error: "Search failed" });
    }
});

// GET /teachers: returns all the teachers (used to fill the dropdown).
app.get("/teachers", async function (req, res) {
    try {
        const teachers = await db.collection(TEACHERS_COLLECTION).find().toArray();
        res.json(teachers);
    } catch (err) {
        console.error("Error retrieving teachers:", err);
        res.status(500).json({ error: "Failed to retrieve teachers" });
    }
});

// GET /teachers/:id/lessons: returns the lessons taught by one teacher.
// Each teacher document has a "lessons" array holding lesson Ids.
app.get("/teachers/:id/lessons", async function (req, res) {
    try {
        // reject a badly formed id before MongoDB sees it
        if (!ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ error: "Invalid teacher ID" });
        }

        const teacher = await db.collection(TEACHERS_COLLECTION)
            .findOne({ _id: new ObjectId(req.params.id) });
        if (!teacher) {
            return res.status(404).json({ error: "Teacher not found" });
        }

        // $in matches every lesson whose Id is in the teacher's list
        const lessons = await db.collection(LESSONS_COLLECTION)
            .find({ Id: { $in: teacher.lessons } })
            .toArray();

        res.json(lessons);
    } catch (err) {
        console.error("Error retrieving teacher lessons:", err);
        res.status(500).json({ error: "Failed to retrieve lessons" });
    }
});

// ---------- Static images ----------

// 2. Static file middleware: a request to /images/art.jpg returns the file
// art.jpg from the images folder. If the file does not exist, the request
// moves on to the next handler.
app.use("/images", express.static(path.resolve(__dirname, "images")));

// 3. Image not found: reached only when the file above was not found.
app.use("/images", function (req, res) {
    res.status(404).send("Image not found");
});

// 4. Final 404 handler: any other unknown URL ends up here.
// It is last on purpose, so it only answers requests no route matched.
app.use(function (req, res) {
    res.status(404).send("Page not found");
});

// ---------- MongoDB connection and startup ----------

// Connects to Atlas and, if the Lessons collection is empty, inserts the seed lessons.
// Returns a promise so the server only starts once the database is ready.
function connectToMongoDB() {
    return new Promise(function (resolve, reject) {
        // stop early with a clear message if a config value is missing
        if (
            !process.env.MONGODB_PREFIX ||
            !process.env.MONGODB_USERNAME ||
            !process.env.MONGODB_PASSWORD ||
            !process.env.MONGODB_URL
        ) {
            return reject(new Error("Missing MongoDB environment variables"));
        }

        client = new MongoClient(mongoUri);

        client.connect()
            .then(function () {
                db = client.db(DB_NAME);
                console.log("Successfully connected to MongoDB (CourseworkDB)");
                return db.collection(LESSONS_COLLECTION).countDocuments();
            })
            .then(function (count) {
                if (count === 0) {
                    return db.collection(LESSONS_COLLECTION)
                        .insertMany(SEED_LESSONS)
                        .then(function () {
                            console.log("Lessons collection seeded successfully");
                        });
                }
            })
            .then(resolve)
            .catch(reject);
    });
}

// Start listening only after the database connection works.
connectToMongoDB()
    .then(function () {
        app.listen(PORT, "0.0.0.0", function () {
            console.log("App started on port " + PORT);
        });
    })
    .catch(function (err) {
        console.error("Failed to connect to MongoDB:", err);
        process.exit(1);
    });
