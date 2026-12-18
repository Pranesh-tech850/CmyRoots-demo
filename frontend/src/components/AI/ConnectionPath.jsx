import React from "react";

import {
    GitBranch,
    ChevronDown,
    ArrowDown,
    UserRound
} from "lucide-react";

export default function ConnectionPath({ connections = [] }) {

    if (!Array.isArray(connections) || !connections.length) {
        return null;
    }

    return (
        <div className="cmr-ai-connections">

            {connections.map((connection, index) => (

                <details
                    className="cmr-ai-connection"
                    key={index}
                >

                    <summary className="cmr-ai-path-toggle">

                        <GitBranch size={16} />

                        <span>
                            View connection path
                            {connections.length > 1
                                ? ` - ${connection.name}`
                                : ""}
                        </span>

                        <ChevronDown
                            size={16}
                            className="cmr-ai-path-chevron"
                        />

                    </summary>

                    <div className="cmr-ai-path-content">

                    <div className="cmr-ai-relation-title">
                            {connection.title || connection.relation}
                        </div>

                        {/* Connection path visualization */}

                        <div className="cmr-ai-path-tree">

                            {(connection.persons || []).map((person, i) => (

                                <React.Fragment key={i}>

                                    {i > 0 && (

                                        <div className="cmr-ai-path-edge">

                                            <ArrowDown size={15} />

                                            <span>
                                                {connection.path[i - 1]}
                                            </span>

                                            <ArrowDown size={15} />

                                        </div>

                                    )}

                                    <div
                                        className={`cmr-ai-path-person ${
                                            i === connection.persons.length - 1
                                                ? "target"
                                                : ""
                                        }`}
                                    >

                                        <UserRound size={18} />

                                        <strong>{person}</strong>

                                       {i === 0 && (connection.startLabel ?? "You") && (
                                            <small>{connection.startLabel ?? "You"}</small>
                                        )}

                                        {i === connection.persons.length - 1 && (
                                            <small>
                                                {connection.relation}
                                            </small>
                                        )}

                                    </div>

                                </React.Fragment>

                            ))}

                        </div>

                        {/* Relationship explanation */}

                        <div className="cmr-ai-path-explanation">

                            <h4>Relationship explanation</h4>

                            <ol>
                                {(connection.explanation || []).map((step, i) => (
                                    <li key={i}>{step}</li>
                                ))}
                            </ol>

                        </div>

                        <div className="cmr-ai-path-depth">
                            Connection depth: {connection.depth}
                        </div>

                        {connection.basis === "confirmed" && (
                            <div className="cmr-ai-path-note confirmed">
                                Confirmed relationship.
                            </div>
                        )}

                    {connection.basis === "derived" && (
                            <div className="cmr-ai-path-note">
                                Calculated from confirmed relationships only.
                                Pending requests and guesses are never used.
                            </div>
                        )}

                        {connection.basis === "likely" && (
                            <div className="cmr-ai-path-note likely">
                                Likely, not confirmed: this path uses your
                                sibling's parent as your parent. Confirm that
                                relationship to make it certain.
                            </div>
                        )}

                        {connection.inYourTree === false && (
                            <div className="cmr-ai-path-note">
                                {connection.name} is not in your tree yet.
                                You can add them from Suggestions.
                            </div>
                        )}

                    </div>

                </details>

            ))}

        </div>
    );
}