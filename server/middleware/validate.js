const { z } = require('zod');

const validate = (schema) => (req, res, next) => {
    try {
        // Validate request body, query, and params against the schema
        // We typically validate body for POST/PUT, query for GET
        const dataToValidate = {
            body: req.body,
            query: req.query,
            params: req.params,
        };

        // If the schema is a Zod object, we can parse directly.
        // Usually we define the schema to match the structure of { body, query, params }
        // or just pass the specific part schema.

        // Strategy: The schema passed should be for the request body by default, 
        // or a complex object if we want to validate query/params too.
        // For simplicity in this project, let's assume 'schema' validates req.body 
        // unless it's a specific shape.

        // Actually, a better pattern is: validate(z.object({ body: ... }))

        schema.parse(dataToValidate);
        next();
    } catch (error) {
        if (error instanceof z.ZodError) {
            return res.status(400).json({
                error: 'Validation Error',
                details: error.issues.map(e => ({
                    path: e.path.join('.'),
                    message: e.message
                }))
            });
        }
        next(error);
    }
};

module.exports = validate;
